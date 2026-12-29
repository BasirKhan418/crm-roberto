import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { withSendLock } from '@/db/repository/send-lock';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { resolveLocaleFromValue } from '@/lib/i18n/locale';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { previewSendEmailTemplate } from '@/lib/company-settings/server';
import { formatInvoiceDisplayNumber, translate } from '@/lib/i18n/messages';
import { createStageTimer } from '@/lib/diagnostics/stage-timer';
import { sendInvoiceDocument, type InvoiceSendMode } from '@/lib/invoices/send-invoice';
import { buildValidationError } from '@/utils/api/validation';
import { invoiceSendRecipientsSchema } from '@/validators/project-billing.schema';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { payableTotalOf, type InvoiceRetention } from '@/lib/construction/retention';

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * M02/F5: GET /api/invoices/[id]/send?locale=en|fr → the company's "invoice send" email template rendered
 * for this invoice, to prefill the send modal. {{link}} stays literal (the payment link exists only at send
 * time). Same authorization as POST. `subject` / `body` are null when there is no template for that locale.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!auth.success) return auth.response;

    const locale = resolveLocaleFromValue(request.nextUrl.searchParams.get('locale') ?? undefined, resolveLocaleFromValue(auth.user.locale, 'fr'));
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    await ConnectDb();
    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id }))
      .select('_id userId status invoiceNumber dueDate totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax totalExcludingTax clientSnapshot.fullName')
      .lean();
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    // R-03/R-04: the amount offered in the message is what is left to pay, as in the PDF ("Reste à payer").
    const payments = await Payment.find(scopedFilter(auth.tenant, 'userId', { invoiceId: invoice._id, status: 'succeeded' }))
      .select('amount')
      .lean();
    // Test report C6: a retenue de garantie still withheld is not due yet.
    const amountDue = Math.max(0, payableTotalOf(invoice as { totalIncludingTax?: number; retention?: InvoiceRetention | null }) - payments.reduce((sum, payment) => sum + (payment.amount ?? 0), 0));

    const companyResult = await getCompanyProfileByUserId(
      auth.tenant,
      await resolveCompanyOwnerUserId({ userId: String(invoice.userId), companyId: auth.companyId })
    );
    const profile = companyResult.success ? (companyResult.profile as { companyName?: string | null; ownerName?: string | null }) : null;

    // Garage report 18 Dec 2026 (RG12): a paid invoice is sent as a paid copy, with its own wording.
    if ((invoice as { status?: string }).status === 'paid' && (invoice as { invoiceKind?: string | null }).invoiceKind !== 'credit_note') {
      const number = formatInvoiceDisplayNumber(locale, invoice.invoiceNumber);
      const amount = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format((invoice.totalIncludingTax ?? 0) / 100);
      return NextResponse.json({
        success: true,
        subject: translate(locale, 'serverMessages.paidCopySubject', { number }),
        body: translate(locale, 'serverMessages.paidCopyBody', { client: invoice.clientSnapshot?.fullName ?? '', number, amount }),
      });
    }
    const preview = await previewSendEmailTemplate({
      companyId: auth.companyId,
      kind: 'invoiceSend',
      locale,
      values: {
        clientName: invoice.clientSnapshot?.fullName ?? '',
        documentNumber: formatInvoiceDisplayNumber(locale, invoice.invoiceNumber),
        amount: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(
          amountDue / 100
        ),
        dueDate: invoice.dueDate ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(new Date(invoice.dueDate)) : '',
        companyName: profile?.companyName || profile?.ownerName || 'CRM',
      },
    });
    return NextResponse.json({ success: true, subject: preview.subject, body: preview.body });
  } catch (error) {
    console.error('[GET /api/invoices/[id]/send]', error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    // KI-004 diagnostics: per-stage timings, logged only when a send is slow (> 3 s); never logs content.
    const timer = createStageTimer();
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!auth.success) return auth.response;
    timer.mark('auth');

    const body = await request.json();
    const { email, subject, message, locale: rawLocale, sendMode: rawSendMode } = body as {
      email?: string;
      subject?: string;
      message?: string;
      locale?: string;
      sendMode?: string;
    };
    // M07/B5: optional multi-recipient keys (omitted = the pre-M07 single recipient).
    const recipients = invoiceSendRecipientsSchema.safeParse({ to: (body as { to?: unknown })?.to, cc: (body as { cc?: unknown })?.cc });
    if (!recipients.success) {
      return NextResponse.json(buildValidationError(recipients.error), { status: 400 });
    }
    const locale = resolveLocaleFromValue(rawLocale, resolveLocaleFromValue(auth.user.locale, 'fr'));
    const sendMode: InvoiceSendMode = rawSendMode === 'online' ? 'online' : 'normal';

    const { id } = await params;

    // Client report 27 Dec 2026: a second request for the same invoice while the first one is sending is refused.
    const send = await withSendLock('invoice', id, () => sendInvoiceDocument({
      tenant: auth.tenant,
      companyId: auth.companyId,
      userId: auth.user.id,
      invoiceId: id,
      // Client spec 21 Dec 2026 §4.2: « Envoyer comme décompte » (situations only).
      input: { email, subject, message, locale, sendMode, to: recipients.data.to, cc: recipients.data.cc, historyDocType: (body as { asStatement?: unknown })?.asStatement === true ? 'decompte' : 'invoice' },
      appUrl: process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin,
      timer,
    }));
    if (!send.ran) {
      return NextResponse.json({ success: false, code: 'already_sending', message: createI18nKey('sendDialog.errors.alreadySending') }, { status: 409 });
    }
    const result = send.result;
    timer.report('POST /api/invoices/[id]/send', id);
    if (!result.ok) {
      if (result.response) return result.response;
      return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.invoiceSentSuccessfully"),
      // Additive keys only: the queued delivery (KI-004) and the explicit recipients (M07/B5).
      ...(result.delivery === 'queued' ? { delivery: result.delivery } : {}),
      ...(recipients.data.to ? { recipients: { to: result.to, cc: result.cc } } : {}),
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error sending invoice") }, { status: 500 });
  }
}
