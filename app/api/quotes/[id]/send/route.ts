import { NextRequest, NextResponse } from 'next/server';

import { createStageTimer } from '@/lib/diagnostics/stage-timer';
import Quote from '@/db/models/Quote';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { withSendLock } from '@/db/repository/send-lock';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { quoteExpiryDate } from '@/lib/quotes/terms';
import { getQuoteById, refreshDraftTotals, updateQuoteStatusById } from '@/db/repository/quote';
import { vehicleLabel } from '@/lib/vehicles/format';
import { createActivityLog } from '@/db/repository/activity';
import { trialEmailGate, trialQuotaGate } from '@/db/repository/trial';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { previewSendEmailTemplate, resolveSendMessage } from '@/lib/company-settings/server';
import { scopedFilter } from '@/lib/tenant';
import { sendQuoteEmail } from '@/lib/email';
import { markDocumentSend, prepareDocumentSend } from '@/db/repository/document-send';
import { checkRecipients } from '@/lib/send/recipients';
import { missingCompanyInfo, type CompanyInfoSource } from '@/lib/quotes/company-info';
import { enqueueDocumentDelivery, pdfRenderMode, renderPdfSpec, type PdfDocumentSpec } from '@/lib/pdf/delivery';
import { buildQuotePdfProps, computeQuotePdfLines, unpricedItemCount } from '@/lib/pdf/quote-pdf-data';
import { buildSignUrl, generateSignToken, generateTokenExpiry } from '@/lib/tokens';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export const runtime = 'nodejs';

/** "AB-123-CD · Peugeot 308", or null without a vehicle. */
function quoteVehicleText(snapshot: { plate?: string | null; make?: string | null; model?: string | null } | null | undefined): string | null {
  if (!snapshot?.plate) return null;
  const label = vehicleLabel(snapshot);
  return label ? `${snapshot.plate} · ${label}` : snapshot.plate;
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** One line for the e-mail footer: the stored address, or street + postal code + city. */
function companyAddressLine(company: { address?: string | null; streetNumber?: string | null; streetName?: string | null; postalCode?: string | null; city?: string | null } | null): string | null {
  if (!company) return null;
  if (company.address?.trim()) return company.address.replace(/\s*\n\s*/g, ', ').trim();
  const street = [company.streetNumber, company.streetName].filter(Boolean).join(' ');
  const town = [company.postalCode, company.city].filter(Boolean).join(' ');
  return [street, town].filter(Boolean).join(', ') || null;
}

/**
 * M02/F5: GET /api/quotes/[id]/send?locale=en|fr → the company's "quote send" email template rendered for
 * this quote, to prefill the send modal. {{link}} stays literal (the signing link only exists at send time).
 * Same authorization as POST. `subject` / `body` are null when the company has no template for that locale.
 * `missingCompanyInfo` (test report C8): the company details the quote would show empty ("phone", "address",
 * "vatNumber"), so the modal can warn before sending, with a link to the company profile.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;

    const locale: 'en' | 'fr' = request.nextUrl.searchParams.get('locale') === 'fr' ? 'fr' : 'en';
    const { id } = await params;
    const quote = /^[a-f0-9]{24}$/i.test(id) ? await getQuoteById(auth.tenant, id) : null;
    if (!quote) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    const companyResult = await getCompanyProfileByUserId(auth.tenant, await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }));
    const company = companyResult.success ? (companyResult.profile as { companyName?: string | null; ownerName?: string | null }) : null;
    const total = computeQuotePdfLines(quote).totals.totalIncludingTax;
    const validUntil = quoteExpiryDate(new Date(quote.date), quote.validityDays);

    const preview = await previewSendEmailTemplate({
      companyId: auth.companyId,
      kind: 'quoteSend',
      locale,
      values: {
        clientName: quote.clientSnapshot.fullName,
        documentNumber: quote.quoteNumber,
        amount: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { style: 'currency', currency: 'EUR' }).format(total / 100),
        dueDate: new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(validUntil),
        companyName: company?.companyName || company?.ownerName || '',
      },
    });
    const missing = missingCompanyInfo(companyResult.success ? (companyResult.profile as CompanyInfoSource) : null);
    // v3 C11/I25: the send dialog blocks a 0 € quote, warns about lines without a price, and writes its default
    // message with the quote's subject, signed with the manager's name.
    return NextResponse.json({
      success: true,
      subject: preview.subject,
      body: preview.body,
      missingCompanyInfo: missing,
      zeroTotal: total <= 0,
      unpricedLines: unpricedItemCount(quote),
      quoteSubject: quote.subject ?? null,
      senderName: company?.ownerName?.trim() || null,
    });
  } catch (error) {
    console.error('[GET /api/quotes/[id]/send]', error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    // KI-004 diagnostics: per-stage timings, logged only when a send is slow (> 3 s); never logs content.
    const timer = createStageTimer();
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;
    timer.mark('auth');
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    // Client report 27 Dec 2026: a second request for the same quote while the first one is sending is refused.
    const send = await withSendLock('quote', id, () => sendQuote(request, id, auth, timer));
    if (send.ran) return send.result;
    return NextResponse.json({ success: false, code: 'already_sending', message: createI18nKey('sendDialog.errors.alreadySending') }, { status: 409 });
  } catch (error) {
    console.error('Error sending quote:', error);
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error sending quote") }, { status: 500 });
  }
}

type AuthorizedRoute = Extract<Awaited<ReturnType<typeof authorizeCompanyRoute>>, { success: true }>;

async function sendQuote(request: NextRequest, id: string, auth: AuthorizedRoute, timer: ReturnType<typeof createStageTimer>): Promise<NextResponse> {
  try {
    const body = await request.json();
    const { email, recipients: rawRecipients, subject, message, locale: rawLocale } = body as {
      email?: string;
      /** Client spec 21 Dec 2026 §1.3 (G3): 1 main recipient (signs) + any number of copies (PDF only). */
      recipients?: { to?: string; cc?: string[] };
      subject?: string;
      message?: string;
      locale?: string;
    };

    const locale: 'en' | 'fr' = rawLocale === 'fr' ? 'fr' : 'en';
    await refreshDraftTotals(auth.tenant, id);
    const quote = await getQuoteById(auth.tenant, id);
    timer.mark('load');
    if (!quote) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    if (!['draft', 'sent', 'rejected'].includes(quote.status) || quote.signedStatus === 'signed') {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.cannotSendASignedQuoteFromIts") },
        { status: 403 }
      );
    }

    // v3 C11: a quote at 0 € is never sent (an imported tender without prices gave one).
    if (computeQuotePdfLines(quote).totals.totalIncludingTax <= 0) {
      return NextResponse.json({ success: false, message: createI18nKey('quoteSend.zeroTotal') }, { status: 400 });
    }

    const legacyTo = typeof email === 'string' && email.trim() ? email.trim() : quote.clientSnapshot.email?.trim() ?? '';
    if (!(rawRecipients?.to ?? legacyTo)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientEmailIsRequired") }, { status: 400 });
    }
    const checked = checkRecipients({ to: rawRecipients?.to ?? legacyTo, cc: rawRecipients?.cc ?? [] });
    if (!checked.ok) {
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey(checked.messageKey, checked.email ? { email: checked.email } : undefined),
          errors: [{ field: `recipients.${checked.field}`, message: createI18nKey(checked.messageKey, checked.email ? { email: checked.email } : undefined) }],
        },
        { status: 400 }
      );
    }
    const recipients = checked.value;
    const recipientEmail = recipients.to;

    // Trial: the PDF counts as a generated document (once per quote) and the send as an email.
    const trialLimited = (await trialQuotaGate(auth.companyId, 'documents', `quote:${String(quote._id)}`)) ?? (await trialEmailGate(auth.companyId));
    if (trialLimited) return trialLimited;
    const deliveryRecord = { companyId: auth.companyId, type: 'quote' as const, id: String(quote._id), number: quote.quoteNumber };

    const companyResult = await getCompanyProfileByUserId(auth.tenant, await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }));
    const company = companyResult.success ? (companyResult.profile as Record<string, unknown>) : null;
    timer.mark('profile');

    // v3 I27: the attached PDF comes from the same builder as the downloaded one (company footer, terms, no status).
    const pdfProps = await buildQuotePdfProps({ tenant: auth.tenant, companyId: auth.companyId, userId: auth.user.id, quote, locale, profile: company });
    const derivedTotals = pdfProps.totals;
    const quoteData = pdfProps.quote;
    const baseCompanyData = pdfProps.company;
    timer.mark('extras');

    // KI-004 (M07-D15): PDF_RENDER_MODE=queue renders + emails in the document-delivery worker; inline renders here.
    const pdfSpec: PdfDocumentSpec = { template: 'quote', props: { quote: quoteData, company: baseCompanyData, locale } };
    const queued = pdfRenderMode() === 'queue';
    let pdfBuffer: Buffer | null = null;
    if (!queued) {
      try {
        pdfBuffer = await renderPdfSpec(pdfSpec, deliveryRecord);
        timer.mark('pdf');
      } catch {
        return NextResponse.json({ success: false, message: createI18nKey("serverMessages.failedToGeneratePdf") }, { status: 500 });
      }
    }

    const signatureToken = generateSignToken();
    const signatureTokenExpiry = generateTokenExpiry(30);
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    const signUrl = buildSignUrl(signatureToken, baseUrl);

    const tokenUpdateResult = await Quote.updateOne(
      scopedFilter(auth.tenant, 'user', { _id: id }),
      {
        $set: {
          signatureToken,
          signatureTokenExpiry,
          signedStatus: 'not_signed',
          signedAt: null,
          adminReplyMessage: null,
          // Always persist the actual recipient email so reply routes use the right address
          'clientSnapshot.email': recipientEmail,
          // rejectedSignToken intentionally kept: old rejection link returns
          // 'link_no_longer_valid' (410) instead of 'not_found' (404)
        },
      }
    );

    if (tokenUpdateResult.matchedCount === 0) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    // M02/B6: company email template (used when the subject / message is empty; link always kept).
    const validUntil = quoteExpiryDate(new Date(quote.date), quote.validityDays);
    const sendMessage = await resolveSendMessage({
      companyId: auth.companyId,
      kind: 'quoteSend',
      locale,
      subject,
      message,
      values: {
        clientName: quote.clientSnapshot.fullName,
        documentNumber: quote.quoteNumber,
        amount: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { style: 'currency', currency: 'EUR' }).format(
          derivedTotals.totalIncludingTax / 100
        ),
        dueDate: new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(validUntil),
        companyName: baseCompanyData?.companyName || baseCompanyData?.ownerName || '',
        link: signUrl,
      },
    });

    timer.mark('token');
    // Client spec 21 Dec 2026 §1.3 (G3): the send is recorded per recipient (who, when, opened or not).
    const prepared = await prepareDocumentSend({
      companyId: auth.companyId,
      docType: 'quote',
      docId: quote._id,
      docNumber: quote.quoteNumber,
      sentBy: auth.user.id,
      subject: sendMessage.subject ?? null,
      recipients,
      attachments: [{ name: `${quote.quoteNumber}.pdf`, kind: 'quote' }],
      baseUrl,
    });
    const emailParams = {
      to: recipientEmail,
      cc: recipients.cc,
      pixelUrls: prepared.pixelUrls,
      clientName: quote.clientSnapshot.fullName,
      quoteNumber: quote.quoteNumber,
      quoteDate: quote.date,
      totalIncludingTax: derivedTotals.totalIncludingTax,
      validityDays: quote.validityDays ?? 30,
      signUrl,
      subject: sendMessage.subject,
      messageBody: sendMessage.messageBody,
      locale,
      companyName: baseCompanyData?.companyName || baseCompanyData?.ownerName || 'CRM',
      company: {
        companyName: baseCompanyData?.companyName,
        ownerName: baseCompanyData?.ownerName,
        address: companyAddressLine(baseCompanyData) ?? undefined,
        phone: baseCompanyData?.phone ?? undefined,
        email: baseCompanyData?.businessEmail ?? undefined,
        vatNumber: baseCompanyData?.vatNumber ?? undefined,
        logoUrl: baseCompanyData?.logoUrl,
      },
      clientCompanyName: quote.clientSnapshot.companyName ?? null,
      // v3 I25: the quote's subject in the e-mail subject and summary; replies go to the company.
      quoteSubject: quote.subject ?? null,
      // Garage report 18 Dec 2026 (RG6): the vehicle in the e-mail summary, as on the PDF.
      quoteVehicle: quoteVehicleText((quote as { vehicleSnapshot?: { plate?: string | null; make?: string | null; model?: string | null } | null }).vehicleSnapshot),
      replyTo: baseCompanyData?.businessEmail || null,
    };

    if (queued) {
      const enqueued = await enqueueDocumentDelivery({
        companyId: auth.companyId,
        userId: auth.user.id,
        record: { type: 'quote', id: String(quote._id), number: quote.quoteNumber },
        pdf: JSON.parse(JSON.stringify(pdfSpec)) as PdfDocumentSpec,
        email: { kind: 'quote', params: JSON.parse(JSON.stringify(emailParams)) },
        after: {
          kind: 'quote',
          quoteId: String(quote._id),
          markSent: quote.status === 'draft' || quote.status === 'rejected',
          activity: { sentTo: recipientEmail, signatureTokenExpiry: signatureTokenExpiry.toISOString() },
          sendId: prepared.sendId,
        },
      });
      if (enqueued) {
        timer.mark('enqueue');
        timer.report('POST /api/quotes/[id]/send', id);
        // Additive key: the email leaves from the worker; the quote turns "sent" once it did.
        return NextResponse.json({ success: true, message: createI18nKey("serverMessages.quoteSentForSigning"), signUrl, delivery: 'queued' });
      }
      // Valkey unreachable: deliver in this request (never lose the send).
      try {
        pdfBuffer = await renderPdfSpec(pdfSpec, deliveryRecord);
        timer.mark('pdf');
      } catch {
        return NextResponse.json({ success: false, message: createI18nKey("serverMessages.failedToGeneratePdf") }, { status: 500 });
      }
    }

    try {
      await sendQuoteEmail({ ...emailParams, pdfBuffer: pdfBuffer ?? undefined });
    } catch (sendError) {
      await markDocumentSend(prepared.sendId, 'failed', sendError instanceof Error ? sendError.message : null);
      throw sendError;
    }
    await markDocumentSend(prepared.sendId, 'sent');
    timer.mark('email');


    if (quote.status === 'draft' || quote.status === 'rejected') {
      await updateQuoteStatusById(auth.tenant, id, { to: 'sent' });
      timer.mark('status');
    }


    await createActivityLog(auth.user.id, {
      action: 'quote_sent',
      entityType: 'quote',
      entityName: quote.quoteNumber,
      entityId: quote._id,
      metadata: {
        sentTo: recipientEmail,
        sentCc: recipients.cc,
        quoteEmailSent: true,
        signLinkGenerated: true,
        signatureTokenExpiry: signatureTokenExpiry.toISOString(),
      },
    });

    timer.report('POST /api/quotes/[id]/send', id);
    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.quoteSentForSigning"), signUrl });
  } catch (error) {
    console.error('Error sending quote:', error);
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error sending quote") },
      { status: 500 }
    );
  }
}
