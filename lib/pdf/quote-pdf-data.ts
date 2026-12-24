/**
 * Test report v3 (I27): the ONE place that turns a quote into the props of QuotePdfTemplate. Used by the PDF
 * download (renderQuotePdf), the send route (PDF attached to the e-mail) and the signing page's download, so the
 * three PDFs are identical: same company footer (RCS, matricule, authorisation, IBAN), same terms (subject, site
 * address, dates, payment schedule, retention), and the signature once signed.
 */
import { unitText } from '@/lib/units/display';
import QuoteSignature from '@/db/models/QuoteSignature';
import TenderDocument from '@/db/models/TenderDocument';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { insuranceFields } from '@/lib/pdf/company-data';
import type { getQuoteById } from '@/db/repository/quote';
import { extractClientSnapshot } from '@/lib/address';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';
import type { QuotePdfCompany, QuotePdfQuote } from '@/lib/pdf/QuotePdfTemplate';
import { applyGlobalDiscountToLines, computeQuoteLine, computeQuoteTotalsFromComputedLines, keepIssuedTotals, lineMentionOf } from '@/lib/quote-calculations';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { supplySplitFor } from '@/lib/vehicles/supply-split-server';
import type { VehicleSnapshot } from '@/lib/vehicles/format';
import { loadAttentionLine } from '@/lib/clients/attention-server';

export type QuoteForPdf = NonNullable<Awaited<ReturnType<typeof getQuoteById>>>;

export type QuoteTotals = {
  totalExcludingTaxBeforeDiscount: number;
  totalDiscountExcludingTax: number;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  /** Client report 17 Dec 2026 B3/B4: overall discount (percent, amount), Σ line net and the VAT per rate. */
  globalDiscountPercent: number;
  globalDiscountExcludingTax: number;
  linesExcludingTax: number;
  vatByRate: Array<{ rate: number; base: number; vat: number }>;
};

/** Lines and totals recomputed from the base data (a stale stored total is never printed). */
export function computeQuotePdfLines(quote: Pick<QuoteForPdf, 'lineItems'> & Partial<Pick<QuoteForPdf, 'status' | 'totalExcludingTax' | 'totalVat' | 'totalIncludingTax'>> & { globalDiscountPercent?: number | null }) {
  const computedLines = quote.lineItems.map((item) =>
    computeQuoteLine({
      kind: item.kind,
      quantity: item.quantity,
      unitPriceExcludingTax: item.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
      discountPercentage: item.discountPercentage,
      vatRate: item.vatRate,
    })
  );
  // Client report 18 Dec 2026 B3: with an overall discount the lines print it (« 3,00 % » on each line, net totals
  // that add up to the quote's total after discount); without one `printed` is `computedLines` itself.
  const printed = applyGlobalDiscountToLines(computedLines, quote.globalDiscountPercent ?? 0);
  const lineItems = quote.lineItems.map((item, index) => {
    const computed = printed[index];
    // « PM » / « Inclus » is printed instead of « 0,00 € » on an article without a price.
    const mention = lineMentionOf({ kind: item.kind, mention: (item as { mention?: unknown }).mention, unitPriceExcludingTax: computed.unitPriceExcludingTax, baseUnitPriceExcludingTax: computed.baseUnitPriceExcludingTax });
    return {
      ...(mention ? { mention } : {}),
      name: item.name,
      quantity: computed.quantity,
      baseUnitPriceExcludingTax: computed.baseUnitPriceExcludingTax,
      unitPriceExcludingTax: computed.unitPriceExcludingTax,
      discountPercentage: computed.discountPercentage,
      vatRate: computed.vatRate,
      totalExcludingTaxBeforeDiscount: computed.totalExcludingTaxBeforeDiscount,
      discountAmountExcludingTax: computed.discountAmountExcludingTax,
      totalExcludingTax: computed.totalExcludingTax,
      vatAmount: computed.vatAmount,
      totalIncludingTax: computed.totalIncludingTax,
      kind: item.kind ?? 'item',
      number: item.number ?? null,
      level: item.level ?? 0,
      unit: unitText(item.unit) || null,
    };
  });
  // Client report 17 Dec 2026 B3/B4: same totals as the editor and the stored quote, overall discount included.
  // A quote that left the company keeps the VAT it was sent with (client list 23 Dec 2026 §2).
  const computedTotals = computeQuoteTotalsFromComputedLines(computedLines, quote.globalDiscountPercent ?? 0);
  const totals: QuoteTotals = quote.status && quote.status !== 'draft' ? keepIssuedTotals(computedTotals, quote, computedLines.length) : computedTotals;
  return { lineItems, totals };
}

/**
 * v3 C11: articles of a quote that have no price (the send dialog warns, the PDF would show 0,00 €).
 * Client report 18 Dec 2026 B3: a « PM » / « Inclus » article is not « without price »: it prints its mention.
 */
export function unpricedItemCount(quote: Pick<QuoteForPdf, 'lineItems'>): number {
  return quote.lineItems.filter((item) => (item.kind ?? 'item') === 'item' && !(item.baseUnitPriceExcludingTax > 0) && !(item.unitPriceExcludingTax > 0) && !lineMentionOf(item)).length;
}

/** Client list 23 Dec 2026 §2: stored on the quote; an older quote made from a tender reads them on the tender. */
async function tenderReferences(companyId: string, quote: QuoteForPdf): Promise<{ tenderReference: string | null; tenderLot: string | null }> {
  if (quote.tenderReference || quote.tenderLot || !quote.tenderDocumentId) return { tenderReference: quote.tenderReference ?? null, tenderLot: quote.tenderLot ?? null };
  const tender = await TenderDocument.findOne({ _id: quote.tenderDocumentId, companyId })
    .select('response.projectReference response.lot')
    .lean<{ response?: { projectReference?: string | null; lot?: string | null } | null } | null>();
  return { tenderReference: text(tender?.response?.projectReference), tenderLot: text(tender?.response?.lot) };
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** The company block of the PDF from the company profile (every legal identifier and the bank details). */
export function quotePdfCompany(profile: Record<string, unknown> | null): QuotePdfCompany | null {
  if (!profile) return null;
  return {
    companyName: text(profile.companyName) ?? '',
    ownerName: text(profile.ownerName) ?? '',
    address: text(profile.address),
    streetNumber: text(profile.streetNumber),
    streetName: text(profile.streetName),
    postalCode: text(profile.postalCode),
    city: text(profile.city),
    country: text(profile.country),
    phone: text(profile.phone) ?? '',
    businessEmail: text(profile.businessEmail) ?? '',
    vatNumber: text(profile.vatNumber) ?? '',
    rcsNumber: text(profile.rcsNumber),
    businessAuthorizationNumber: text(profile.businessAuthorizationNumber),
    matriculeNumber: text(profile.matriculeNumber),
    iban: text(profile.iban),
    bankName: text(profile.bankName),
    // Client report 16 Dec 2026: printed with its label when the profile carries one.
    bic: text(profile.bic),
    legalIdentifier: text(profile.legalIdentifier),
    logoUrl: text(profile.logoUrl),
    // v3 I17: insurance and qualifications (same mapping as the invoices, lib/pdf/company-data.ts).
    ...insuranceFields(profile),
  };
}

export async function loadQuoteCompanyProfile(params: { tenant: TenantScope; companyId: string; userId: string }): Promise<Record<string, unknown> | null> {
  const result = await getCompanyProfileByUserId(params.tenant, await resolveCompanyOwnerUserId({ userId: params.userId, companyId: params.companyId }));
  return result.success ? (result.profile as Record<string, unknown>) : null;
}

/**
 * Props of QuotePdfTemplate for a quote. `profile` can be passed when the caller already loaded the company
 * profile (the send route also needs it for the e-mail).
 */
export async function buildQuotePdfProps(params: {
  tenant: TenantScope;
  companyId: string;
  userId: string;
  quote: QuoteForPdf;
  locale: 'en' | 'fr';
  profile?: Record<string, unknown> | null;
}): Promise<{ quote: QuotePdfQuote; company: QuotePdfCompany | null; totals: QuoteTotals; profile: Record<string, unknown> | null }> {
  const { quote, locale } = params;
  const profile = params.profile !== undefined ? params.profile : await loadQuoteCompanyProfile(params);

  const signature =
    quote.signedStatus === 'signed'
      ? await QuoteSignature.findOne(scopedFilter(params.tenant, 'userId', { quoteId: quote._id, isUsed: true }))
          .sort({ signedAt: -1, createdAt: -1 })
          .select({ signatureDataUrl: 1, signedAt: 1, signerName: 1, signerRole: 1, approvalText: 1 })
          .lean<{ signatureDataUrl?: string; signedAt?: Date; signerName?: string | null; signerRole?: string | null; approvalText?: string | null } | null>()
      : null;

  const { lineItems, totals } = computeQuotePdfLines(quote);
  const vehicle = quote as { companyId?: unknown; vehicleId?: unknown; vehicleSnapshot?: VehicleSnapshot | null };
  const vehicleExtras = vehicle.vehicleId
    ? { vehicleSnapshot: vehicle.vehicleSnapshot ?? null, supplySplit: await supplySplitFor({ companyId: vehicle.companyId, vehicleId: vehicle.vehicleId, lineItems: quote.lineItems }) }
    : {};
  const billTo = quote.billToSnapshot && quote.billToClientId && quote.billToClientId !== quote.clientId ? quote.billToSnapshot : null;

  const pdfQuote: QuotePdfQuote = {
    ...vehicleExtras,
    quoteNumber: quote.quoteNumber,
    date: quote.date,
    status: quote.status,
    clientSnapshot: { ...extractClientSnapshot(quote.clientSnapshot), attention: await loadAttentionLine(params.companyId, quote.clientId, locale) },
    lineItems,
    ...totals,
    signedStatus: quote.signedStatus ?? 'not_signed',
    signedAt: quote.signedAt ?? signature?.signedAt ?? null,
    signatureDataUrl: signature?.signatureDataUrl ?? null,
    signerName: signature?.signerName ?? null,
    signerRole: signature?.signerRole ?? null,
    approvalText: signature?.approvalText ?? null,
    notes: quote.notes ?? null,
    paymentTerms: quote.paymentTerms ?? null,
    validityDays: quote.validityDays ?? 30,
    ...(await tenderReferences(params.companyId, quote)),
    subject: quote.subject ?? null,
    siteAddress: quote.siteAddress ?? null,
    plannedStartDate: quote.plannedStartDate ?? null,
    plannedEndDate: quote.plannedEndDate ?? null,
    paymentSchedule: quote.paymentSchedule ?? [],
    retentionPercent: quote.retentionPercent ?? 0,
    retentionMonths: quote.retentionMonths ?? 12,
    billToSnapshot: billTo ? extractClientSnapshot(billTo) : null,
    ...(await buildPdfExtras({
      companyId: params.companyId,
      entity: 'quote',
      customFields: (quote as { customFields?: Record<string, unknown> | null }).customFields,
      locale,
    })),
  };
  return { quote: pdfQuote, company: quotePdfCompany(profile), totals, profile };
}
