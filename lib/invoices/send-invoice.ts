/**
 * POST /api/invoices/[id]/send, moved out of the route unchanged (M07/B5) so project billing can send right after
 * issuing, plus:
 *  - M07/B5 multi-recipient sending: optional `to` (1–10) / `cc` lists; without them the recipient is resolved exactly
 *    as before (billing email → snapshot email → the `email` field). Every send appends sendHistory.
 *  - Credit notes (status "paid") are sendable as a document; they never get a payment link (normal mode forced).
 *  - Advance / progress / final / credit-note PDFs (lib/pdf/project-billing-pdf.ts); standard PDFs unchanged.
 *  - KI-004 (M07-D15): PDF_RENDER_MODE=queue renders + emails in the document-delivery worker (lib/pdf/delivery.ts).
 * Server-only.
 */
import mongoose from 'mongoose';
import type { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import StripeConnect from '@/db/models/StripeConnect';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { insuranceFields, type PdfCompanyData } from '@/lib/pdf/company-data';
import { trialEmailGate, trialFeatureGate, trialQuotaGate } from '@/db/repository/trial';
import { extractClientSnapshot } from '@/lib/address';
import { resolveSendMessage } from '@/lib/company-settings/server';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';
import type { StageTimer } from '@/lib/diagnostics/stage-timer';
import { formatInvoiceDisplayNumber, translate } from '@/lib/i18n/messages';
import { enqueueDocumentDelivery, pdfRenderMode, PdfRenderError, renderPdfSpec, type DeliveryEmail, type DocumentDeliveryJobData, type PdfDocumentSpec } from '@/lib/pdf/delivery';
import { recordDelivery, sendDeliveryEmail } from '@/lib/pdf/delivery-job';
import { markDocumentSend, prepareDocumentSend } from '@/db/repository/document-send';
import { PROJECT_BILLING_PDF_FIELDS, projectBillingPdfDataOf } from '@/lib/pdf/project-billing-pdf';
import { withProjectTermLabel } from '@/lib/pdf/project-billing-terms';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { buildInvoicePayUrl, generatePaymentToken, generateTokenExpiry, isTokenExpired } from '@/lib/tokens';
import { createI18nKey } from "@/lib/i18n/messages";
import { supplySplitFor } from '@/lib/vehicles/supply-split-server';
import { payableTotalOf, type InvoiceRetention } from '@/lib/construction/retention';
import { loadAttentionLine } from '@/lib/clients/attention-server';

export type InvoiceSendMode = 'normal' | 'online';

export type InvoiceSendInput = {
  email?: string;
  subject?: string;
  message?: string;
  locale: 'en' | 'fr';
  sendMode: InvoiceSendMode;
  /** M07/B5: explicit recipients (already validated, 1–10). */
  to?: string[];
  cc?: string[];
  /** Client spec 21 Dec 2026 §4.2: a situation sent as « Décompte n° X » is kept in the history as such. */
  historyDocType?: 'invoice' | 'decompte';
};

export type InvoiceSendResult =
  | { ok: true; delivery: 'sent' | 'queued'; to: string[]; cc: string[] }
  | { ok: false; status: number; message: string; /** Trial refusals (402): the complete answer, with its code. */ response?: NextResponse };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendInvoiceDocument(params: {
  tenant: TenantScope;
  companyId: string;
  userId: string;
  invoiceId: string;
  input: InvoiceSendInput;
  appUrl: string;
  timer?: StageTimer;
}): Promise<InvoiceSendResult> {
  const { tenant, input, timer } = params;
  const locale = input.locale;
  const customSubject = typeof input.subject === 'string' && input.subject.trim() ? input.subject.trim() : undefined;
  const customMessageBody = typeof input.message === 'string' && input.message.trim() ? input.message.trim() : undefined;

  await ConnectDb();

  if (!mongoose.Types.ObjectId.isValid(params.invoiceId)) {
    return { ok: false, status: 404, message: createI18nKey("serverMessages.invoiceNotFound") };
  }

  const invoice = await Invoice.findOne(scopedFilter(tenant, 'userId', { _id: params.invoiceId }))
    .select(
      `_id userId clientId invoiceNumber quoteNumber subject claimId date dueDate status lineItems totalExcludingTax totalVat totalIncludingTax globalDiscountExcludingTax depositPercentage notes paymentToken paymentTokenExpiry clientSnapshot ownerSnapshot customFields companyId vehicleId vehicleSnapshot creditedAmountExclTax creditedAmountInclTax ${PROJECT_BILLING_PDF_FIELDS}`
    )
    .lean();
  timer?.mark('load');

  if (!invoice) {
    return { ok: false, status: 404, message: createI18nKey("serverMessages.invoiceNotFound") };
  }

  // Client report 17 Dec 2026 (I8): a draft is issued (numbered, locked) before it can be sent.
  if (invoice.status === 'draft') {
    return { ok: false, status: 409, message: createI18nKey("invoices.draft.notIssued") };
  }

  const isCreditNote = (invoice as { invoiceKind?: string | null }).invoiceKind === 'credit_note';
  // Garage report 18 Dec 2026 (RG12): a paid invoice can be sent again as a paid copy (« copie acquittée »): the PDF
  // with its payments, never a payment link.
  const paidCopy = invoice.status === 'paid' && !isCreditNote;
  // A credit note or a paid invoice has nothing to collect: never a payment link.
  const sendMode: InvoiceSendMode = isCreditNote || paidCopy ? 'normal' : input.sendMode;

  const invoiceOwnerId = String(invoice.userId);

  // Trial: no online payment link, the PDF counts as a generated document (once per invoice), the send as an email.
  const trialRefusal =
    (sendMode === 'online' ? await trialFeatureGate(params.companyId, 'onlinePayments') : null) ??
    (await trialQuotaGate(params.companyId, 'documents', `invoice:${String(invoice._id)}`)) ??
    (await trialEmailGate(params.companyId));
  if (trialRefusal) return { ok: false, status: 402, message: createI18nKey('trial.errors.sendBlocked'), response: trialRefusal };

  if (sendMode === 'online') {
    const stripeConnect = await StripeConnect.findOne(scopedFilter(tenant, 'userId', { userId: await resolveCompanyOwnerUserId({ userId: invoiceOwnerId, companyId: params.companyId }) }))
      .select('onboardingComplete chargesEnabled payoutsEnabled')
      .lean<{ onboardingComplete?: boolean; chargesEnabled?: boolean; payoutsEnabled?: boolean } | null>();

    if (!stripeConnect?.onboardingComplete || !stripeConnect?.chargesEnabled) {
      return { ok: false, status: 422, message: createI18nKey("serverMessages.pleaseConnectStripeBeforeSendingInvoiceWith") };
    }
  }

  let to: string[];
  const cc = input.cc ?? [];
  if (input.to && input.to.length > 0) {
    to = input.to;
  } else {
    const clientDoc = await Client.findOne(scopedFilter(tenant, 'user', { _id: invoice.clientId }))
      .select('billingEmail')
      .lean<{ billingEmail?: string | null } | null>();

    const billingEmail = clientDoc?.billingEmail?.trim() ?? '';
    const snapshotEmail = invoice.clientSnapshot?.email?.trim() ?? '';
    const providedEmail = typeof input.email === 'string' && input.email.trim() ? input.email.trim() : '';

    let recipientEmail = billingEmail || snapshotEmail;

    if (providedEmail) {
      const providedLower = providedEmail.toLowerCase();
      const snapshotLower = snapshotEmail.toLowerCase();
      const billingLower = billingEmail.toLowerCase();

      const isLegacyDefaultSnapshot = Boolean(billingEmail) && providedLower === snapshotLower && providedLower !== billingLower;
      recipientEmail = isLegacyDefaultSnapshot ? billingEmail : providedEmail;
    }

    if (!recipientEmail) {
      return { ok: false, status: 400, message: createI18nKey("serverMessages.clientEmailIsRequired") };
    }

    if (!EMAIL_REGEX.test(recipientEmail)) {
      return { ok: false, status: 400, message: createI18nKey("serverMessages.invalidEmailAddress") };
    }
    to = [recipientEmail];
  }

  const appUrl = params.appUrl;
  let paymentUrl: string | null = null;

  if (sendMode === 'online') {
    let paymentToken = typeof invoice.paymentToken === 'string' && invoice.paymentToken.trim() ? invoice.paymentToken : null;
    let paymentTokenExpiry = invoice.paymentTokenExpiry ?? null;

    if (!paymentToken || isTokenExpired(paymentTokenExpiry)) {
      paymentToken = generatePaymentToken();
      paymentTokenExpiry = generateTokenExpiry(30);
      await Invoice.updateOne(
        scopedFilter(tenant, 'userId', { _id: invoice._id }),
        { $set: { paymentToken, paymentTokenExpiry } }
      );
    }

    paymentUrl = buildInvoicePayUrl(paymentToken, appUrl);
  }

  const companyResult = await getCompanyProfileByUserId(tenant, await resolveCompanyOwnerUserId({ userId: invoiceOwnerId, companyId: params.companyId }));
  timer?.mark('profile');
  const profile = companyResult.success
    ? (companyResult.profile as PdfCompanyData)
    : null;

  const companyName = profile?.companyName || profile?.ownerName || 'CRM';

  const computedLineItems = invoice.lineItems.map((item) => ({
    name: item.name,
    quantity: item.quantity,
    baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
    discountPercentage: item.discountPercentage,
    discountAmountExcludingTax: item.discountAmountExcludingTax,
    vatRate: item.vatRate,
    totalExcludingTax: item.totalExcludingTax,
    lineType: item.lineType ?? null,
    // M04/B1: structure of invoices converted from structured quotes.
    kind: (item as { kind?: string | null }).kind ?? 'item',
    number: (item as { number?: string | null }).number ?? null,
    level: (item as { level?: number | null }).level ?? 0,
    unit: (item as { unit?: string | null }).unit ?? null,
  }));
  const depositPercentage = typeof invoice.depositPercentage === 'number' ? invoice.depositPercentage : 100;

  const totalExcludingTaxBeforeDiscount = computedLineItems.reduce(
    (sum, item) => sum + item.baseUnitPriceExcludingTax * item.quantity,
    0
  );
  // Client report 17 Dec 2026 B3/B4: the overall discount of the source quote is part of the discount shown.
  const totalDiscountExcludingTax = computedLineItems.reduce(
    (sum, item) => sum + item.discountAmountExcludingTax,
    0
  ) + Math.max(0, Number((invoice as { globalDiscountExcludingTax?: number | null }).globalDiscountExcludingTax ?? 0));

  const payments = await Payment.find(
    scopedFilter(tenant, 'userId', {
      invoiceId: invoice._id,
      status: 'succeeded',
    })
  )
    .sort({ paidAt: -1, createdAt: -1 })
    .select('amount method type paidAt createdAt')
    .lean();

  // R-03/R-04: the email's "Amount due" is what is left to pay, the same figure as "Reste à payer" in the attached PDF.
  const totalPaid = payments.reduce((sum, payment) => sum + (payment.amount ?? 0), 0);
  const amount = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    style: 'currency',
    currency: 'EUR',
  }).format(Math.max(0, payableTotalOf(invoice as { totalIncludingTax?: number; retention?: InvoiceRetention | null }) - totalPaid) / 100);

  const baseCompanyData = profile
    ? {
        companyName: profile.companyName ?? profile.ownerName ?? 'CRM',
        ownerName: profile.ownerName ?? null,
        address: profile.address ?? null,
        streetNumber: profile.streetNumber ?? null,
        streetName: profile.streetName ?? null,
        postalCode: profile.postalCode ?? null,
        city: profile.city ?? null,
        country: profile.country ?? null,
        phone: profile.phone ?? null,
        businessEmail: profile.businessEmail ?? null,
        vatNumber: profile.vatNumber ?? null,
        // Test report v3 I27: the e-mailed PDF carries the same legal identifiers and bank details as the download.
        rcsNumber: profile.rcsNumber ?? null,
        businessAuthorizationNumber: profile.businessAuthorizationNumber ?? null,
        matriculeNumber: profile.matriculeNumber ?? null,
        iban: profile.iban ?? null,
        bankName: profile.bankName ?? null,
        legalIdentifier: profile.legalIdentifier ?? null,
        logoUrl: profile.logoUrl ?? null,
        ...insuranceFields(profile as Record<string, unknown>),
      }
    : null;

  const pdfExtras = await buildPdfExtras({
    companyId: params.companyId,
    entity: 'invoice',
    customFields: (invoice as { customFields?: Record<string, unknown> | null }).customFields,
    locale,
  });
  timer?.mark('extras');

  // M09/B7: company terminology on the "project" label (project invoices only).
  // Client spec 21 Dec 2026 §4.2: « Envoyer comme décompte » — only a situation; same PDF titled « Décompte n° X ».
  const asStatement = input.historyDocType === 'decompte';
  if (asStatement && (invoice as { invoiceKind?: string | null }).invoiceKind !== 'progress') {
    return { ok: false, status: 400, message: createI18nKey('billing.validation.statementOnlyProgress') };
  }
  const projectBilling = await withProjectTermLabel(projectBillingPdfDataOf(invoice as Parameters<typeof projectBillingPdfDataOf>[0]), params.companyId, locale, {
    invoiceId: (invoice as { _id?: unknown })._id as never,
    projectId: (invoice as { projectId?: unknown }).projectId as never,
    asStatement,
  });
  const pdf: PdfDocumentSpec = {
    template: 'invoice',
    props: {
      invoice: {
        ...pdfExtras,
        // Garage sector: vehicle details and parts / labour (absent without a vehicle: layout unchanged).
        ...(invoice.vehicleId ? { vehicleSnapshot: invoice.vehicleSnapshot ?? null, supplySplit: await supplySplitFor(invoice) } : {}),
        status: invoice.status,
        invoiceNumber: invoice.invoiceNumber,
        quoteNumber: invoice.quoteNumber ?? null,
        date: invoice.date,
        dueDate: invoice.dueDate ?? null,
        clientSnapshot: { ...extractClientSnapshot(invoice.clientSnapshot), attention: await loadAttentionLine(invoice.companyId, invoice.clientId, locale) },
        ownerSnapshot: invoice.ownerSnapshot?.fullName ? { fullName: String(invoice.ownerSnapshot.fullName), companyName: invoice.ownerSnapshot.companyName ?? null } : null,
        // Garage QA report 18 Dec 2026 (G9, RG14): who the owner line is, and the subject.
        ownerRole: (invoice as { claimId?: unknown }).claimId ? 'insured' : invoice.vehicleId ? 'client' : 'owner',
        subject: (invoice as { subject?: string | null }).subject ?? null,
        lineItems: computedLineItems,
        totalExcludingTaxBeforeDiscount,
        totalDiscountExcludingTax,
        totalExcludingTax: invoice.totalExcludingTax,
        totalVat: invoice.totalVat,
        totalIncludingTax: invoice.totalIncludingTax,
        depositPercentage,
        notes: invoice.notes ?? null,
        payments: payments.map((payment) => ({
          amount: payment.amount,
          method: payment.method,
          type: payment.type,
          paidAt: payment.paidAt ?? null,
          createdAt: payment.createdAt ?? null,
        })),
        // M07/B5: only on project invoices / credit notes (absent = the standard layout, unchanged).
        ...(projectBilling ? { projectBilling } : {}),
      },
      company: baseCompanyData,
      paymentUrl,
      locale,
    },
  };

  // RG12: a paid copy says so (unless the user typed their own subject / message).
  const paidCopyText = paidCopy
    ? {
        subject: translate(locale, 'serverMessages.paidCopySubject', { number: formatInvoiceDisplayNumber(locale, invoice.invoiceNumber) }),
        body: translate(locale, 'serverMessages.paidCopyBody', { client: invoice.clientSnapshot?.fullName ?? '', number: formatInvoiceDisplayNumber(locale, invoice.invoiceNumber), amount: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format((invoice.totalIncludingTax ?? 0) / 100) }),
      }
    : null;
  // M02/B6: company email template (used when the subject / message is empty; link always kept).
  const sendMessage = paidCopyText
    ? { subject: customSubject?.trim() || paidCopyText.subject, messageBody: customMessageBody?.trim() || paidCopyText.body }
    : await resolveSendMessage({
    companyId: params.companyId,
    kind: 'invoiceSend',
    locale,
    subject: customSubject,
    message: customMessageBody,
    values: {
      clientName: invoice.clientSnapshot?.fullName ?? '',
      documentNumber: formatInvoiceDisplayNumber(locale, invoice.invoiceNumber),
      amount,
      dueDate: invoice.dueDate
        ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(new Date(invoice.dueDate))
        : '',
      companyName,
      link: sendMode === 'online' ? paymentUrl ?? '' : '',
    },
  });

  const explicitRecipients = Boolean(input.to && input.to.length > 0);
  // §4.2: a décompte travels as « Decompte-<n>-<number>.pdf », like its title « Décompte n° <n> ».
  const statementSequence = (projectBilling as { sequence?: number | null } | null)?.sequence ?? null;
  const attachmentName = asStatement && statementSequence
    ? `${locale === 'fr' ? 'Decompte' : 'Statement'}-${statementSequence}-${formatInvoiceDisplayNumber(locale, invoice.invoiceNumber)}.pdf`
    : null;
  // Client spec 21 Dec 2026 §1.3 (G3): the send is recorded per recipient (first address = main recipient).
  const prepared = await prepareDocumentSend({
    companyId: params.companyId,
    docType: input.historyDocType ?? 'invoice',
    docId: invoice._id,
    docNumber: invoice.invoiceNumber,
    sentBy: params.userId,
    subject: sendMessage.subject ?? null,
    recipients: { to: to[0].toLowerCase(), cc: [...new Set([...to.slice(1), ...cc].map((entry) => entry.toLowerCase()))].filter((entry) => entry !== to[0].toLowerCase()) },
    attachments: [{ name: attachmentName ?? `${invoice.invoiceNumber}.pdf`, kind: 'invoice' }],
    baseUrl: params.appUrl,
  });
  const email: DeliveryEmail = {
    kind: 'invoice',
    params: {
      to: explicitRecipients ? to.join(', ') : to[0],
      recipients: { to, cc },
      pixelUrls: prepared.pixelUrls,
      clientName: invoice.clientSnapshot?.fullName ?? 'Client',
      invoiceNumber: invoice.invoiceNumber,
      paymentUrl,
      amount,
      // Client report 27 Dec 2026: the payment due date, when there is something to pay.
      dueDate: isCreditNote || paidCopy ? null : invoice.dueDate ?? null,
      companyName,
      logoUrl: profile?.logoUrl ?? null,
      locale,
      includeOnlinePayment: sendMode === 'online',
      subject: sendMessage.subject,
      messageBody: sendMessage.messageBody,
      attachmentName,
    },
  };
  const job: DocumentDeliveryJobData = {
    companyId: params.companyId,
    userId: params.userId,
    record: { type: 'invoice', id: String(invoice._id), number: invoice.invoiceNumber },
    pdf: JSON.parse(JSON.stringify(pdf)) as PdfDocumentSpec,
    email,
    after: { kind: 'invoice', invoiceId: String(invoice._id), sendHistory: { sentBy: params.userId, to, cc }, sendId: prepared.sendId },
  };

  if (pdfRenderMode() === 'queue' && (await enqueueDocumentDelivery(job))) {
    timer?.mark('enqueue');
    return { ok: true, delivery: 'queued', to, cc };
  }

  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await renderPdfSpec(pdf, { companyId: params.companyId, ...job.record });
  } catch (error) {
    await markDocumentSend(prepared.sendId, 'failed', error instanceof Error ? error.message : null);
    if (error instanceof PdfRenderError) return { ok: false, status: 500, message: createI18nKey("serverMessages.failedToGeneratePdf") };
    throw error;
  }
  timer?.mark('pdf');

  try {
    await sendDeliveryEmail(email, pdfBuffer);
  } catch (error) {
    await markDocumentSend(prepared.sendId, 'failed', error instanceof Error ? error.message : null);
    throw error;
  }
  timer?.mark('email');

  await recordDelivery({ tenant, companyId: params.companyId, userId: params.userId, record: job.record, after: job.after });
  timer?.mark('status');

  return { ok: true, delivery: 'sent', to, cc };
}
