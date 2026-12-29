import { Document, Link, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { PdfLogo } from '@/lib/pdf/PdfLogo';
import { PdfSupplySplit } from '@/lib/pdf/PdfSupplySplit';
import { PdfVehicleBlock } from '@/lib/pdf/PdfVehicleBlock';
import type { SupplySplit } from '@/lib/vehicles/supply-split';
import type { VehicleSnapshot } from '@/lib/vehicles/format';
import { insuranceLines } from '@/lib/pdf/company-data';
import { PDF_FOOTER_NOTE_MAX, PDF_PAGE_FOOTER_RESERVE, PdfPageFooter, pdfPageFooterReserve } from '@/lib/pdf/PdfPageFooter';
import { StructuredLineRows } from '@/lib/pdf/StructuredLineRows';
import { formatPdfPercent } from '@/lib/pdf/pdf-format';
import { isStructuredLineList } from '@/lib/quote-calculations';
import { amountCentsToWords } from '@/lib/reminders/amount-in-words';

import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { getPaymentMethodLabel, getPaymentTypeLabel } from '@/lib/payments';
import { hasStructuredAddress } from '@/lib/address';
import type { AddressDetails as SharedAddressDetails } from '@/lib/address';
import type { ProjectBillingPdfData } from '@/lib/pdf/project-billing-pdf';
import { withClientWord } from '@/lib/terminology-client';

type InvoiceAddressDetails = SharedAddressDetails;

interface InvoiceCompanyData {
  companyName?: string | null;
  ownerName?: string | null;
  address?: string | null;
  streetNumber?: string | null;
  streetName?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  phone?: string | null;
  businessEmail?: string | null;
  vatNumber?: string | null;
  rcsNumber?: string | null;
  businessAuthorizationNumber?: string | null;
  matriculeNumber?: string | null;
  iban?: string | null;
  bankName?: string | null;
  legalIdentifier?: string | null;
  logoUrl?: string | null;
  /** v3 I17: insurance and qualifications, printed in the body when set (lib/pdf/company-data.ts). */
  decennaleInsurer?: string | null;
  decennalePolicyNumber?: string | null;
  decennaleValidUntil?: string | null;
  rcInsurer?: string | null;
  rcPolicyNumber?: string | null;
  rcValidUntil?: string | null;
  qualifications?: string | null;
}

interface InvoiceLineItem {
  name: string;
  quantity: number;
  baseUnitPriceExcludingTax: number;
  discountPercentage: number;
  discountAmountExcludingTax: number;
  vatRate: number;
  totalExcludingTax: number;
  lineType?: 'catalog' | 'custom' | 'free_text' | 'item' | null;
  /** M04/B1: structure (absent on legacy lines). */
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
}

interface InvoicePaymentItem {
  amount: number;
  method: string;
  type: 'deposit' | 'full' | 'remaining_balance';
  paidAt?: string | Date | null;
  createdAt?: string | Date | null;
}

interface InvoiceData {
  /** M02/B4: custom field values printed under the parties block (already formatted, definition order). */
  customFieldRows?: { label: string; value: string }[];
  /** Garage sector: the vehicle printed under the parties, and parts / labour under the net total. */
  vehicleSnapshot?: VehicleSnapshot | null;
  supplySplit?: SupplySplit | null;
  /** M02/B4+B6: company legal mentions, printed only when provided. */
  legalMentions?: string | null;
  /** M02/B4+B6: company footer text, printed only when provided. */
  footerText?: string | null;
  /** The company's word for "client", when it uses another one. */
  clientTerm?: { one: string; other: string } | null;
  status?: 'draft' | 'unpaid' | 'partial_paid' | 'paid' | 'overdue' | 'deposit_paid' | 'initial_paid';
  invoiceNumber: string;
  quoteNumber?: string | null;
  date: string | Date;
  dueDate?: string | Date | null;
  clientSnapshot: {
    fullName: string;
    companyName?: string | null;
    address?: string | null;
    addressDetails?: InvoiceAddressDetails | null;
    email?: string | null;
    phone?: string | null;
    vatNumber?: string | null;
    /** Garage report 18 Dec 2026 (FG1): « À l'attention de M. Jean Dupont, Gestionnaire de flotte » (company clients). */
    attention?: string | null;
  };
  /** Test report v3 I22: the maître d'ouvrage of an invoice made out to a bill-to (null otherwise). */
  ownerSnapshot?: { fullName: string; companyName?: string | null } | null;
  /**
   * Garage QA report 18 Dec 2026 (G9): who ownerSnapshot is. "insured" = claim invoice to the insurer, "client" =
   * garage invoice to a bill-to (fleet, leasing), "owner" (default) = the building trades' maître d'ouvrage.
   */
  ownerRole?: 'owner' | 'insured' | 'client';
  /** Garage QA report 18 Dec 2026 (RG14): the invoice subject, printed under the parties. */
  subject?: string | null;
  lineItems: InvoiceLineItem[];
  totalExcludingTaxBeforeDiscount: number;
  /** Line discounts + the overall discount below. */
  totalDiscountExcludingTax: number;
  /** Client report 27 Dec 2026 (BUG-03): overall discount of the source quote, printed on its own row (absent when none). */
  globalDiscountExcludingTax?: number | null;
  globalDiscountPercent?: number | null;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  lateFeeAmountCents?: number;
  depositPercentage?: number;
  notes?: string | null;
  payments?: InvoicePaymentItem[];
  /** Client report 17 Dec 2026 (I14/I15): TTC of the credit notes issued on this invoice (absent when none). */
  creditedAmountInclTax?: number;
  /**
   * M07/B5: advance / progress / final invoices and credit notes (title, progress table, advance deduction, contract
   * summary, credited invoice). Absent on standard invoices, whose layout is unchanged (byte-identical PDF).
   */
  projectBilling?: ProjectBillingPdfData | null;
}

interface InvoicePdfTemplateProps {
  invoice: InvoiceData;
  company: InvoiceCompanyData | null;
  paymentUrl?: string | null;
  locale?: 'en' | 'fr';
}

const translations = {
  en: {
    invoice: 'INVOICE',
    date: 'Date',
    dueDate: 'Due date',
    dueInline: 'Due',
    issuerInfo: 'Issuer',
    bankLabel: 'Bank:',
    ibanLabel: 'IBAN:',
    clientInfo: 'Client',
    billedTo: 'Billed to',
    ownerLine: 'Project owner',
    insuredLine: 'Insured',
    vehicleOwnerLine: 'Customer',
    subjectLine: 'Subject',
    quoteRef: 'Quote',
    name: 'Name',
    company: 'Company',
    phone: 'Phone',
    email: 'Email',
    address: 'Address',
    addressLine1: 'Address line 1',
    addressLine2: 'Address line 2',
    vat: 'VAT',
    rcs: 'RCS',
    businessAuthorization: 'Business auth.',
    matricule: 'Matricule',
    iban: 'IBAN',
    bankName: 'Bank',
    legalIdentifier: 'Legal ID',
    lineItems: 'Services / Products',
    colDesc: 'Description',
    colQty: 'Qty',
    colUnit: 'Unit excl.',
    colDiscount: 'Discount',
    colVat: 'VAT %',
    colTotal: 'Total HT',
    totalExcl: 'Total excl. tax',
    totalDiscount: 'Discount',
    globalDiscount: 'Overall discount',
    totalNet: 'Total excl. tax (net)',
    totalVat: 'VAT',
    lateFees: 'Late fees',
    totalIncl: 'Total incl. tax',
    paymentSummary: 'Payment summary',
    paymentStatus: 'Payment status',
    totalInvoiceAmount: 'Total invoice amount',
    statusUnpaid: 'Unpaid',
    statusDepositPaid: 'Partially paid',
    statusPaid: 'Paid',
    statusOverdue: 'Overdue',
    depositDue: 'Deposit due',
    totalPaid: 'Total paid',
    remaining: 'Remaining',
    paymentLink: 'Online payment link',
    paymentHistory: 'Payment history',
    paymentDate: 'Date',
    paymentMethod: 'Method',
    paymentType: 'Type',
    paymentAmount: 'Amount',
    paymentTypeDeposit: 'Partial',
    paymentTypeFull: 'Full payment',
    paymentTypeRemaining: 'Partial payment',
    notes: 'Notes',
    additionalInfo: 'Additional information',
    legalMentions: 'Legal mentions',
    page: 'Page',
    totalDue: 'Total due',
    alreadyPaid: 'Already paid',
    creditedAmount: 'Credit notes applied',
    balanceDue: 'Balance due',
  },
  fr: {
    invoice: 'FACTURE',
    date: 'Date',
    dueDate: '\u00c9ch\u00e9ance',
    dueInline: '\u00c9ch\u00e9ance',
    issuerInfo: '\u00c9metteur',
    bankLabel: 'Banque\u00a0:',
    ibanLabel: 'IBAN\u00a0:',
    clientInfo: 'Client',
    billedTo: 'Factur\u00e9 \u00e0',
    ownerLine: "Ma\u00eetre d'ouvrage",
    insuredLine: 'Assur\u00e9',
    vehicleOwnerLine: 'Client',
    subjectLine: 'Objet',
    quoteRef: 'Devis',
    name: 'Nom',
    company: 'Soci\u00e9t\u00e9',
    phone: 'T\u00e9l\u00e9phone',
    email: 'E-mail',
    address: 'Adresse',
    addressLine1: 'Adresse ligne 1',
    addressLine2: 'Adresse ligne 2',
    vat: 'TVA',
    rcs: 'RCS',
    businessAuthorization: 'Autorisation d\'établissement',
    matricule: 'Matricule',
    iban: 'IBAN',
    bankName: 'Banque',
    legalIdentifier: 'Identifiant légal',
    lineItems: 'Prestations / Produits',
    colDesc: 'Description',
    colQty: 'Qt\u00e9',
    colUnit: 'Unitaire HT',
    colDiscount: 'Remise',
    colVat: 'TVA %',
    colTotal: 'Total HT',
    totalExcl: 'Total HT',
    totalDiscount: 'Remise',
    globalDiscount: 'Remise globale',
    totalNet: 'Total HT (net)',
    totalVat: 'TVA',
    lateFees: 'Pénalités de retard',
    totalIncl: 'Total TTC',
    paymentSummary: 'R\u00e9sum\u00e9 des paiements',
    paymentStatus: 'Statut de paiement',
    totalInvoiceAmount: 'Montant total facture',
    statusUnpaid: 'Impay\u00e9e',
    statusDepositPaid: 'Partiellement pay\u00e9e',
    statusPaid: 'Pay\u00e9e',
    statusOverdue: 'En retard',
    depositDue: 'Acompte \u00e0 payer',
    totalPaid: 'Total pay\u00e9',
    remaining: 'Reste \u00e0 payer',
    paymentLink: 'Lien de paiement en ligne',
    paymentHistory: 'Historique des paiements',
    paymentDate: 'Date',
    paymentMethod: 'M\u00e9thode',
    paymentType: 'Type',
    paymentAmount: 'Montant',
    paymentTypeDeposit: 'Partiel',
    paymentTypeFull: 'Paiement complet',
    paymentTypeRemaining: 'Paiement partiel',
    notes: 'Notes',
    additionalInfo: 'Informations complémentaires',
    legalMentions: 'Mentions légales',
    page: 'Page',
    totalDue: 'Total dû',
    alreadyPaid: 'Déjà payé',
    creditedAmount: 'Avoirs imputés',
    balanceDue: 'Reste à payer',
  },
} as const;

const PAGE_INSET = 34;
/**
 * Client report 27 Dec 2026 (pagination): a text up to this length stays in one piece; a longer one may break across
 * two pages. It used to move to the next page as a whole and leave a blank area (or a page more).
 */
const SHORT_TEXT = 400;
/** A title keeps at least its first lines with it. */
const TITLE_PRESENCE = 44;

const styles = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: '#0f172a',
    paddingTop: 26,
    // R-02: room for the footer printed at the bottom of every page.
    paddingBottom: PDF_PAGE_FOOTER_RESERVE,
    paddingHorizontal: PAGE_INSET,
    backgroundColor: '#ffffff',
  },
  topHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    marginBottom: 10,
  },
  identityCard: {
    width: '48%',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#f8fafc',
  },
  identityTitle: {
    fontSize: 9,
    letterSpacing: 1.5,
    color: '#475569',
    marginBottom: 2,
  },
  identityNumber: {
    fontSize: 18,
    fontWeight: 700,
    color: '#0b1f5d',
    marginBottom: 4,
  },
  identityMetaRow: {
    flexDirection: 'row',
    gap: 16,
  },
  identityMetaCol: {
    flex: 1,
    gap: 2,
  },
  label: {
    fontSize: 8,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  value: {
    fontSize: 10,
    color: '#0f172a',
  },
  section: {
    marginBottom: 8,
  },
  // No bottom margin on the block of the lines: react-pdf counts it as room the block needs, so a table that just
  // fitted the page was moved to the next one as a whole and left the first page nearly empty (27 Dec 2026). The
  // block after it has the space instead (afterLines).
  linesSection: {
    marginBottom: 0,
  },
  afterLines: {
    marginTop: 16,
  },
  sectionTitle: {
    fontSize: 9,
    fontWeight: 700,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: '#334155',
    marginBottom: 6,
  },
  partyRow: {
    flexDirection: 'row',
    gap: 12,
  },
  partyBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: '#ffffff',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingVertical: 2.5,
  },
  infoRowLast: {
    borderBottomWidth: 0,
  },
  infoKey: {
    width: '32%',
    color: '#64748b',
    fontSize: 8.5,
  },
  infoValue: {
    width: '68%',
    textAlign: 'right',
    color: '#0f172a',
    fontSize: 9.5,
  },
  infoValueFull: {
    width: '100%',
    textAlign: 'left',
    color: '#0f172a',
    fontSize: 9.5,
  },
  table: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#e2e8f0',
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    minHeight: 20,
    alignItems: 'center',
  },
  tableRow: {
    flexDirection: 'row',
    minHeight: 20,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  rowAlt: {
    backgroundColor: '#f8fafc',
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  cell: {
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    fontSize: 8.5,
  },
  freeTextRow: {
    flexDirection: 'row',
    minHeight: 18,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#f1f5f9',
  },
  freeTextCell: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    fontSize: 8.5,
    fontStyle: 'italic',
    color: '#475569',
    width: '100%',
  },
  colDesc: { width: '30%' },
  colQty: { width: '8%' },
  colUnit: { width: '14%' },
  colDiscount: { width: '20%' },
  colVat: { width: '8%' },
  colTotal: { width: '20%' },
  right: {
    textAlign: 'right',
  },
  financialRow: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  totalsSection: {
    flexBasis: '47%',
    width: '47%',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    overflow: 'hidden',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  grandTotal: {
    backgroundColor: '#eef2ff',
    borderBottomWidth: 0,
  },
  totalLabel: {
    color: '#334155',
    fontSize: 9,
  },
  totalValue: {
    color: '#0f172a',
    fontSize: 10,
    fontWeight: 700,
  },
  // R-03: payment summary — status next to the title, the balance due stands out.
  paymentBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 9,
    backgroundColor: '#ffffff',
  },
  paymentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  paymentHeaderTitle: {
    fontSize: 9,
    fontWeight: 700,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: '#334155',
  },
  paymentLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  paymentLineLabel: {
    fontSize: 9,
    color: '#475569',
  },
  paymentLineAmount: {
    fontSize: 9.5,
    color: '#0f172a',
  },
  balanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 5,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  balanceLabel: {
    fontSize: 10,
    fontWeight: 700,
  },
  balanceAmount: {
    fontSize: 12.5,
    fontWeight: 700,
  },
  statusBadge: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 8.5,
    fontWeight: 700,
  },
  paymentLink: {
    marginTop: 5,
    color: '#1d4ed8',
    fontSize: 9,
    textDecoration: 'underline',
  },
  paymentHistorySection: {
    marginTop: 8,
  },
  notesSection: {
    marginTop: 8,
  },
  supplementarySection: {
    marginTop: 8,
  },
  paymentHistoryHeader: {
    flexDirection: 'row',
    backgroundColor: '#e9eef5',
    borderWidth: 1,
    borderColor: '#d3dde9',
    borderBottomWidth: 0,
  },
  paymentHistoryRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#d3dde9',
    borderTopWidth: 0,
    backgroundColor: '#ffffff',
  },
  paymentCell: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    fontSize: 8,
  },
  payColDate: { width: '30%' },
  payColMethod: { width: '30%' },
  payColType: { width: '20%' },
  payColAmount: { width: '20%' },
  notesBox: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  notesText: {
    fontSize: 9,
    lineHeight: 1.4,
    color: '#334155',
  },
  // R-02: legal mentions — compact, readable small print under a rule (no heavy box).
  legalSection: {
    marginTop: 10,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  legalTitle: {
    fontSize: 8,
    fontWeight: 700,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: '#475569',
    marginBottom: 3,
  },
  legalText: {
    fontSize: 8,
    lineHeight: 1.35,
    color: '#475569',
  },
});

function notEmpty(value?: string | null): string {
  return value && value.trim() ? value : '-';
}

function hasContent(value?: string | null): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function compactValueRows(fields: Array<{ value?: string | null; always?: boolean }>) {
  return fields
    .filter((field) => field.always || hasContent(field.value))
    .map((field) => (field.always ? notEmpty(field.value) : field.value!.trim()));
}

function formatDate(dateValue: string | Date | null | undefined): string {
  if (!dateValue) {
    return '-';
  }

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  return `${day}/${month}/${year}`;
}

/**
 * Splits an address into exactly two display lines:
 *   line1 = street number + street name  (e.g. "15 Rue de l'Industrie")
 *   line2 = postal code + city [+ country]  (e.g. "L-8069 Bertrange Luxembourg")
 *
 * The address stored in DB is expected to use newlines (\n) as the primary
 * separator between logical lines.  A comma is treated as an in-line separator
 * only when there is no newline present at all (legacy single-line format).
 *
 * Rules:
 *  - Split on \n first; if that yields only one part, fall back to splitting on commas.
 *  - First part  → line1  (street number + name, already on the same token)
 *  - Remaining parts joined with a space → line2  (postal code + city + country)
 */
function splitAddressLines(address?: string | null): { line1: string; line2: string } {
  if (!hasContent(address)) {
    return { line1: '-', line2: '-' };
  }

  // Primary split: newline characters
  let parts = address!
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);

  // Fallback: comma split only when there are no newlines at all
  if (parts.length <= 1) {
    parts = address!
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
  }

  if (parts.length === 0) {
    return { line1: '-', line2: '-' };
  }

  if (parts.length === 1) {
    return { line1: parts[0], line2: '-' };
  }

  // If the first part looks like a standalone street number (e.g. "15", "15A", "15bis"),
  // merge it with the next part (street name) so they appear on the same line.
  const streetNumberPattern = /^\d+[a-zA-Z]*$/;
  if (parts.length >= 2 && streetNumberPattern.test(parts[0])) {
    return {
      line1: `${parts[0]} ${parts[1]}`,
      line2: parts.length > 2 ? parts.slice(2).join(' ') : '-',
    };
  }

  // line1 = first part (street number + name already together)
  // line2 = all remaining parts joined with a space (postal code + city + country)
  return {
    line1: parts[0],
    line2: parts.slice(1).join(' '),
  };
}

function combineAddressLines(lines: { line1: string; line2: string }): string {
  if (lines.line1 === '-' && lines.line2 === '-') {
    return '-';
  }

  if (lines.line2 === '-') {
    return lines.line1;
  }

  if (lines.line1 === '-') {
    return lines.line2;
  }

  return `${lines.line1}\n${lines.line2}`;
}

function formatStructuredAddressPdf(details?: InvoiceAddressDetails | null): string {
  if (!hasStructuredAddress(details)) return '-';
  const addressDetails = details!;
  const streetParts = [addressDetails.streetNumber, addressDetails.streetName].map((p) => (p ?? '').trim()).filter(Boolean);
  const line1 = streetParts.join(' ');
  const cityPostal = [addressDetails.postalCode, addressDetails.city].map((p) => (p ?? '').trim()).filter(Boolean).join(' ');
  const country = (addressDetails.country ?? '').trim();
  const line2 = cityPostal && country ? `${cityPostal}, ${country}` : (cityPostal || country);
  const combined = [line1, line2].filter(Boolean).join('\n');
  return combined || '-';
}

/**
 * Returns a formatted address string from either structured fields or a legacy single-string address.
 */
function resolveAddressDisplay(details?: InvoiceAddressDetails | null, legacyAddress?: string | null): string {
  if (hasStructuredAddress(details)) {
    return formatStructuredAddressPdf(details);
  }
  const lines = combineAddressLines(splitAddressLines(legacyAddress));
  return lines;
}

function formatLongDate(dateValue: string | Date | null | undefined, locale: 'en' | 'fr'): string {
  if (!dateValue) {
    return '-';
  }

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return date.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatPrice(cents: number): string {
  const value = (cents || 0) / 100;
  const [intPart, decPart] = value.toFixed(2).split('.');
  const intFormatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${intFormatted},${decPart} €`;
}

function formatDateTime(dateValue: string | Date | null | undefined, locale: 'en' | 'fr'): string {
  if (!dateValue) {
    return '-';
  }

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return date.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function paymentTypeLabel(type: InvoicePaymentItem['type'], locale: 'en' | 'fr') {
  return getPaymentTypeLabel(type, locale);
}

function paymentMethodLabel(method: string, locale: 'en' | 'fr') {
  return getPaymentMethodLabel(method, locale);
}

function getStatusPresentation(
  status: InvoiceData['status'],
  localeText: (typeof translations)['en'] | (typeof translations)['fr']
): { label: string; backgroundColor: string; color: string } {
  // Client report 17 Dec 2026 (I8): a draft's PDF says so (it is not an issued invoice).
  if (status === 'draft') {
    return {
      label: localeText === translations.fr ? 'BROUILLON – non émise' : 'DRAFT – not issued',
      backgroundColor: 'rgba(100, 116, 139, 0.18)',
      color: '#334155',
    };
  }

  if (status === 'partial_paid' || status === 'deposit_paid' || status === 'initial_paid') {
    return {
      label: localeText.statusDepositPaid,
      backgroundColor: 'rgba(217, 119, 6, 0.15)',
      color: '#b45309',
    };
  }

  if (status === 'paid') {
    return {
      label: localeText.statusPaid,
      backgroundColor: 'rgba(34, 197, 94, 0.12)',
      color: '#15803d',
    };
  }

  if (status === 'overdue') {
    return {
      label: localeText.statusOverdue,
      backgroundColor: 'rgba(239, 68, 68, 0.16)',
      color: '#b91c1c',
    };
  }

  return {
    label: localeText.statusUnpaid,
    backgroundColor: 'rgba(100, 116, 139, 0.11)',
    color: '#475569',
  };
}

// ── M07/B5: project billing (only used when invoice.projectBilling is set) ──
const billingTranslations = {
  en: {
    advance: 'ADVANCE INVOICE',
    progress: 'PROGRESS INVOICE',
    progressNumbered: 'PROGRESS INVOICE N° {n}',
    final: 'FINAL INVOICE',
    creditNote: 'CREDIT NOTE',
    project: 'Project',
    creditNoteFor: 'Credit note for invoice',
    reason: 'Reason',
    progressTable: 'Work progress',
    colNo: 'No',
    colDescription: 'Description',
    colUnit: 'Unit',
    colContract: 'Contract qty',
    colPrevious: 'Previous',
    colCumulative: 'Cumulative',
    colThis: 'This period',
    colPercent: 'Cum. %',
    colAmount: 'Amount HT',
    workThisPeriod: 'Work this period excl. tax',
    advanceDeduction: 'Advance deduction',
    advanceDeductionTitle: 'Deduction of advances already invoiced',
    vatRate: 'VAT rate',
    amountExcl: 'Amount excl. tax',
    vatAmount: 'VAT',
    contractSummary: 'Contract summary (excl. tax)',
    contractOriginal: 'Original contract',
    contractAmendments: 'Accepted amendments',
    contractTotal: 'Contract total',
    invoicedToDate: 'Invoiced to date (incl. this invoice)',
    remainingToInvoice: 'Remaining to invoice',
    creditTotal: 'Credit note total',
    retention: 'Retention money {percent}',
    retentionReleased: 'Retention money {percent}, released',
    netToPay: 'Net to pay',
    retentionDueLater: 'Retention, due when released',
    statementNumbered: 'STATEMENT N° {n}',
    statement: 'STATEMENT',
    overallProgress: 'Overall progress of the works',
    retentionCumulative: 'Retentions withheld to date (this one included)',
  },
  fr: {
    advance: "FACTURE D'ACOMPTE",
    progress: 'SITUATION DE TRAVAUX',
    progressNumbered: 'SITUATION DE TRAVAUX N° {n}',
    final: 'FACTURE DE SOLDE',
    creditNote: 'AVOIR',
    project: 'Chantier',
    creditNoteFor: 'Avoir sur la facture',
    reason: 'Motif',
    progressTable: 'Avancement des travaux',
    colNo: 'N°',
    colDescription: 'Désignation',
    colUnit: 'Unité',
    colContract: 'Qté marché',
    colPrevious: 'Précédent',
    colCumulative: 'Cumulé',
    colThis: 'Période',
    colPercent: '% cumulé',
    colAmount: 'Montant HT',
    workThisPeriod: 'Travaux de la période HT',
    advanceDeduction: "Déduction d'acompte",
    advanceDeductionTitle: 'Déduction des acomptes déjà facturés',
    vatRate: 'Taux TVA',
    amountExcl: 'Montant HT',
    vatAmount: 'TVA',
    contractSummary: 'Récapitulatif du marché (HT)',
    contractOriginal: 'Marché initial',
    contractAmendments: 'Avenants acceptés',
    contractTotal: 'Total du marché',
    invoicedToDate: 'Facturé à ce jour (cette facture incluse)',
    remainingToInvoice: 'Reste à facturer',
    creditTotal: "Total de l'avoir",
    retention: 'Retenue de garantie {percent}',
    retentionReleased: 'Retenue de garantie {percent}, libérée',
    netToPay: 'Net à payer',
    retentionDueLater: 'Retenue de garantie, due à la libération',
    statementNumbered: 'DÉCOMPTE N° {n}',
    statement: 'DÉCOMPTE',
    overallProgress: 'Avancement global des travaux',
    retentionCumulative: 'Cumul des retenues de garantie (celle-ci incluse)',
  },
} as const;

const billingStyles = StyleSheet.create({
  projectLine: { fontSize: 9, color: '#334155', marginBottom: 8 },
  amountInWords: { fontSize: 9.5, lineHeight: 1.35, color: '#0f172a' },
  creditRef: { fontSize: 10, fontWeight: 'bold', marginBottom: 2 },
  pColNo: { width: '7%' },
  pColDesc: { width: '25%' },
  pColUnit: { width: '7%' },
  pColQty: { width: '10%' },
  pColPercent: { width: '9%' },
  pColAmount: { width: '12%' },
  smallCell: { fontSize: 8, paddingVertical: 4, paddingHorizontal: 3 },
  deductionRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  dColRate: { width: '30%' },
  dColAmount: { width: '35%' },
  summaryBox: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, padding: 7, marginTop: 8 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 1 },
  summaryText: { fontSize: 8.5, color: '#0f172a' },
  summaryColumns: { flexDirection: 'row', gap: 22 },
  summaryColumn: { flex: 1 },
  summaryStrong: { fontWeight: 'bold' },
});

function formatQuantity(value: number, locale: 'en' | 'fr'): string {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 }).format(value || 0).replace(/[  ]/g, ' ');
}

function formatPercent(value: number, locale: 'en' | 'fr'): string {
  return `${new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }).format(value || 0).replace(/[  ]/g, ' ')}\u00a0%`;
}

function billingTitle(billing: ProjectBillingPdfData, locale: 'en' | 'fr'): string {
  const bt = billingTranslations[locale];
  if (billing.kind === 'advance') return bt.advance;
  if (billing.kind === 'final') return bt.final;
  if (billing.kind === 'credit_note') return bt.creditNote;
  // Client spec 21 Dec 2026 §4.2: « Envoyer comme décompte » → same document, titled « Décompte n° X ».
  if (billing.asStatement) return billing.sequence ? bt.statementNumbered.replace('{n}', String(billing.sequence)) : bt.statement;
  return billing.sequence ? bt.progressNumbered.replace('{n}', String(billing.sequence)) : bt.progress;
}

function ProgressTable({ billing, locale }: { billing: ProjectBillingPdfData; locale: 'en' | 'fr' }) {
  const bt = billingTranslations[locale];
  const cell = [styles.cell, billingStyles.smallCell];
  return (
    <View style={styles.linesSection}>
      <Text style={styles.sectionTitle}>{bt.progressTable}</Text>
      <View style={styles.table}>
        <View style={styles.tableHeader} fixed>
          <Text style={[...cell, billingStyles.pColNo]}>{bt.colNo}</Text>
          <Text style={[...cell, billingStyles.pColDesc]}>{bt.colDescription}</Text>
          <Text style={[...cell, billingStyles.pColUnit]}>{bt.colUnit}</Text>
          <Text style={[...cell, billingStyles.pColQty, styles.right]}>{bt.colContract}</Text>
          <Text style={[...cell, billingStyles.pColQty, styles.right]}>{bt.colPrevious}</Text>
          <Text style={[...cell, billingStyles.pColQty, styles.right]}>{bt.colCumulative}</Text>
          <Text style={[...cell, billingStyles.pColQty, styles.right]}>{bt.colThis}</Text>
          <Text style={[...cell, billingStyles.pColPercent, styles.right]}>{bt.colPercent}</Text>
          <Text style={[...cell, billingStyles.pColAmount, styles.right]}>{bt.colAmount}</Text>
        </View>
        {billing.progressLines.map((line, index) => (
          <View
            key={`progress-${index}`}
            wrap={false}
            style={[styles.tableRow, ...(index % 2 === 1 ? [styles.rowAlt] : []), ...(index === billing.progressLines.length - 1 ? [styles.rowLast] : [])]}
          >
            <Text style={[...cell, billingStyles.pColNo]}>{line.number ?? '-'}</Text>
            <Text style={[...cell, billingStyles.pColDesc]}>{line.description || '-'}</Text>
            <Text style={[...cell, billingStyles.pColUnit]}>{line.unit ?? '-'}</Text>
            <Text style={[...cell, billingStyles.pColQty, styles.right]}>{formatQuantity(line.contractQuantity, locale)}</Text>
            <Text style={[...cell, billingStyles.pColQty, styles.right]}>{formatQuantity(line.previousQuantity, locale)}</Text>
            <Text style={[...cell, billingStyles.pColQty, styles.right]}>{formatQuantity(line.cumulativeQuantity, locale)}</Text>
            <Text style={[...cell, billingStyles.pColQty, styles.right]}>{formatQuantity(line.thisQuantity, locale)}</Text>
            <Text style={[...cell, billingStyles.pColPercent, styles.right]}>{formatPercent(line.cumulativePercent, locale)}</Text>
            <Text style={[...cell, billingStyles.pColAmount, styles.right]}>{formatPrice(line.thisAmountExclTax)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function AdvanceDeduction({ billing, locale }: { billing: ProjectBillingPdfData; locale: 'en' | 'fr' }) {
  const bt = billingTranslations[locale];
  const recovery = billing.advanceRecovery;
  if (!recovery) return null;
  return (
    <View style={[styles.notesSection, styles.afterLines]} wrap={false}>
      <Text style={styles.sectionTitle}>{bt.advanceDeductionTitle}</Text>
      <View style={styles.table}>
        <View style={styles.tableHeader}>
          <Text style={[styles.cell, billingStyles.dColRate]}>{bt.vatRate}</Text>
          <Text style={[styles.cell, billingStyles.dColAmount, styles.right]}>{bt.amountExcl}</Text>
          <Text style={[styles.cell, billingStyles.dColAmount, styles.right]}>{bt.vatAmount}</Text>
        </View>
        {recovery.vatByRate.map((part, index) => (
          <View key={`recovery-${index}`} style={billingStyles.deductionRow}>
            <Text style={[styles.cell, billingStyles.dColRate]}>{`${part.vatRate}%`}</Text>
            <Text style={[styles.cell, billingStyles.dColAmount, styles.right]}>{`- ${formatPrice(part.amountExclTax)}`}</Text>
            <Text style={[styles.cell, billingStyles.dColAmount, styles.right]}>{`- ${formatPrice(part.vatAmount)}`}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function ContractSummary({ billing, locale }: { billing: ProjectBillingPdfData; locale: 'en' | 'fr' }) {
  const bt = billingTranslations[locale];
  const contract = billing.contract;
  if (!contract) return null;
  const row = (label: string, value: string, strong = false) => (
    <View key={label} style={billingStyles.summaryRow}>
      <Text style={strong ? [billingStyles.summaryText, billingStyles.summaryStrong] : billingStyles.summaryText}>{label}</Text>
      <Text style={strong ? [billingStyles.summaryText, billingStyles.summaryStrong] : billingStyles.summaryText}>{value}</Text>
    </View>
  );
  // Client report 27 Dec 2026 (pagination): the contract at the left, what is invoiced at the right (one column took
  // twice the height and often ended up alone on a second page).
  return (
    <View style={billingStyles.summaryBox} wrap={false}>
      <Text style={styles.sectionTitle}>{bt.contractSummary}</Text>
      <View style={billingStyles.summaryColumns}>
        <View style={billingStyles.summaryColumn}>
          {row(bt.contractOriginal, formatPrice(contract.original))}
          {row(bt.contractAmendments, formatPrice(contract.amendments))}
          {row(bt.contractTotal, formatPrice(contract.total), true)}
        </View>
        <View style={billingStyles.summaryColumn}>
          {row(bt.invoicedToDate, formatPrice(contract.invoicedToDate))}
          {row(bt.remainingToInvoice, formatPrice(contract.remaining), true)}
          {/* Client spec 21 Dec 2026 §4.2: overall % progress and the retentions withheld to date. */}
          {typeof billing.overallPercent === 'number' ? row(bt.overallProgress, formatPercent(billing.overallPercent, locale), true) : null}
          {typeof billing.retentionCumulative === 'number' && billing.retentionCumulative > 0 ? row(bt.retentionCumulative, formatPrice(billing.retentionCumulative)) : null}
        </View>
      </View>
    </View>
  );
}

function BillingTotals({ invoice, billing, locale }: { invoice: InvoiceData; billing: ProjectBillingPdfData; locale: 'en' | 'fr' }) {
  const t = translations[locale];
  const bt = billingTranslations[locale];
  const recovery = billing.advanceRecovery?.amountExclTax ?? 0;
  // Client report 16 Dec 2026: a credit note's amounts are stored positive but print negative (they reduce what is owed).
  const signed = (cents: number) => formatPrice(billing.kind === 'credit_note' ? -Math.abs(cents) : cents);
  return (
    <View style={styles.totalsSection}>
      {billing.workBilled !== null && (billing.kind === 'progress' || billing.kind === 'final') ? (
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>{bt.workThisPeriod}</Text>
          <Text style={styles.totalValue}>{formatPrice(billing.workBilled)}</Text>
        </View>
      ) : null}
      {recovery > 0 ? (
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>{bt.advanceDeduction}</Text>
          <Text style={styles.totalValue}>- {formatPrice(recovery)}</Text>
        </View>
      ) : null}
      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>{t.totalNet}</Text>
        <Text style={styles.totalValue}>{signed(invoice.totalExcludingTax)}</Text>
      </View>
      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>{t.totalVat}</Text>
        <Text style={styles.totalValue}>{signed(invoice.totalVat)}</Text>
      </View>
      <View style={[styles.totalRow, styles.grandTotal]}>
        <Text style={styles.totalLabel}>{billing.kind === 'credit_note' ? bt.creditTotal : t.totalIncl}</Text>
        <Text style={styles.totalValue}>{signed(invoice.totalIncludingTax)}</Text>
      </View>
      {billing.retention ? (
        // Test report C6: retenue de garantie on the amount incl. VAT, then what the client pays now.
        <>
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>
              {(billing.retention.released ? bt.retentionReleased : bt.retention).replace('{percent}', `${formatPercent(billing.retention.percent, locale)}`)}
            </Text>
            <Text style={styles.totalValue}>- {formatPrice(billing.retention.amount)}</Text>
          </View>
          <View style={[styles.totalRow, styles.grandTotal]}>
            <Text style={styles.totalLabel}>{bt.netToPay}</Text>
            <Text style={styles.totalValue}>{formatPrice(invoice.totalIncludingTax - billing.retention.amount)}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

/**
 * Client report 27 Dec 2026 (BUG-11): the amount of an advance / progress / final invoice in words, under its totals.
 * It is the last figure of the totals: net to pay when a retention is deducted, else the total incl. VAT. A credit
 * note has nothing to pay, so it prints none.
 */
export function billingAmountInWords(billing: ProjectBillingPdfData, totalIncludingTax: number, locale: 'en' | 'fr'): string | null {
  if (billing.kind === 'credit_note') return null;
  const words = amountCentsToWords(Math.max(0, Math.round(totalIncludingTax - (billing.retention?.amount ?? 0))), locale);
  if (locale === 'en') return `Amount in words: ${words} (${billing.retention ? 'net to pay' : 'total incl. tax'}).`;
  const document = billing.asStatement ? 'Arrêté le présent décompte' : billing.kind === 'progress' ? 'Arrêtée la présente situation' : 'Arrêtée la présente facture';
  return `${document} à la somme de : ${words} (${billing.retention ? 'net à payer' : 'montant TTC'}).`;
}

/**
 * Client report 17 Dec 2026 (R7): the « Total HT » before discount and the « Remise » rows only print when there is
 * a discount: on the lines, or the overall discount of the source quote (render-invoice folds it into
 * totalDiscountExcludingTax; it is also read here in case a caller passes it apart).
 */
export function showInvoiceDiscountRows(invoice: { totalDiscountExcludingTax?: number | null; globalDiscountExcludingTax?: number | null }): boolean {
  return (invoice.totalDiscountExcludingTax ?? 0) > 0 || (invoice.globalDiscountExcludingTax ?? 0) > 0;
}

/** Client report 17 Dec 2026 (R11): a credit note has nothing to collect, so no « Échéance » (due date). */
export function showInvoiceDueDate(billingKind: string | null | undefined): boolean {
  return billingKind !== 'credit_note';
}

export function InvoicePdfTemplate({ invoice, company, paymentUrl = null, locale = 'en' }: InvoicePdfTemplateProps) {
  const billing = invoice.projectBilling ?? null;
  const bt = billingTranslations[locale];
  const t = withClientWord(translations[locale], invoice.clientTerm, locale);
  const displayInvoiceNumber = formatInvoiceDisplayNumber(locale, invoice.invoiceNumber);
  const payments = invoice.payments ?? [];
  const lateFeeAmount = Math.max(0, Math.round(invoice.lateFeeAmountCents ?? 0));
  const grandTotalWithLateFees = invoice.totalIncludingTax + lateFeeAmount;
  const totalPaidAmount = payments.reduce((sum, payment) => sum + Math.max(0, Math.round(payment.amount || 0)), 0);
  // Test report C6: a retenue de garantie still withheld is not due yet (same figure as the online payment and emails).
  const retainedAmount = billing?.retention && !billing.retention.released ? Math.max(0, Math.round(billing.retention.amount)) : 0;
  const creditedAmount = Math.max(0, Math.round(invoice.creditedAmountInclTax ?? 0));
  const remainingAmount = Math.max(0, grandTotalWithLateFees - retainedAmount - creditedAmount - totalPaidAmount);
  const globalDiscount = Math.max(0, invoice.globalDiscountExcludingTax ?? 0);
  const lineDiscount = Math.max(0, invoice.totalDiscountExcludingTax - globalDiscount);
  const amountInWords = billing ? billingAmountInWords(billing, invoice.totalIncludingTax, locale) : null;
  const statusPresentation = getStatusPresentation(invoice.status, t);
  const footerText = invoice.footerText?.trim() ?? '';
  const shortFooterText = footerText && footerText.length <= PDF_FOOTER_NOTE_MAX ? footerText : null;
  const insurance = insuranceLines(company, locale);
  const issuerAddressDetails = company
    ? { streetNumber: company.streetNumber, streetName: company.streetName, postalCode: company.postalCode, city: company.city, country: company.country }
    : null;
  const issuerAddress = resolveAddressDisplay(issuerAddressDetails, company?.address);
  const clientAddress = resolveAddressDisplay(
    invoice.clientSnapshot.addressDetails,
    invoice.clientSnapshot.address
  );
  const issuerRows = compactValueRows([
    { value: company?.companyName || company?.ownerName, always: true },
    { value: issuerAddress, always: true },
    { value: company?.phone, always: true },
    { value: company?.businessEmail, always: true },
    // Browser test 17 Dec 2026 (client report: bank details without labels): labelled, and left out when empty.
    { value: hasContent(company?.bankName) ? `${t.bankLabel} ${company!.bankName!.trim()}` : null },
    { value: hasContent(company?.iban) ? `${t.ibanLabel} ${company!.iban!.trim()}` : null },
  ]);
  const clientRows = compactValueRows([
    { value: invoice.clientSnapshot.fullName, always: true },
    { value: invoice.clientSnapshot.attention },
    { value: clientAddress, always: true },
    { value: invoice.clientSnapshot.phone },
    { value: invoice.clientSnapshot.email },
  ]);
  const ownerName = invoice.ownerSnapshot ? invoice.ownerSnapshot.companyName?.trim() || invoice.ownerSnapshot.fullName : null;
  // Client report 16 Dec 2026: credit-note lines print negative, like its totals.
  const isCreditNote = billing?.kind === 'credit_note';
  const linePrice = isCreditNote ? (cents: number) => formatPrice(-Math.abs(cents)) : formatPrice;

  return (
    <Document>
      <Page size="A4" style={[styles.page, { paddingBottom: pdfPageFooterReserve(shortFooterText) }]}>
        <View style={styles.topHeader}>
          <PdfLogo logoUrl={company?.logoUrl} companyName={company?.companyName || company?.ownerName} />

          <View style={styles.identityCard}>
            <Text style={styles.identityTitle}>{billing ? billingTitle(billing, locale) : t.invoice}</Text>
            <Text style={styles.identityNumber}>{displayInvoiceNumber}</Text>
            <View style={styles.identityMetaRow}>
              <View style={styles.identityMetaCol}>
                <Text style={styles.label}>{t.date}</Text>
                <Text style={styles.value}>{formatDate(invoice.date)}</Text>
              </View>
              {showInvoiceDueDate(billing?.kind) ? (
                <View style={styles.identityMetaCol}>
                  <Text style={styles.label}>{t.dueDate}</Text>
                  <Text style={styles.value}>{invoice.dueDate ? formatLongDate(invoice.dueDate, locale) : '-'}</Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        <View style={styles.section} wrap={false}>
          <View style={styles.partyRow}>
            <View style={styles.partyBox}>
              <Text style={styles.sectionTitle}>{t.issuerInfo}</Text>
              {issuerRows.map((row, index) => (
                <View
                  key={`issuer-${index}`}
                  style={index === issuerRows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}
                >
                  <Text style={styles.infoValueFull}>{row}</Text>
                </View>
              ))}
            </View>

            <View style={styles.partyBox}>
              <Text style={styles.sectionTitle}>{ownerName ? t.billedTo : t.clientInfo}</Text>
              {clientRows.map((row, index) => (
                <View
                  key={`client-${index}`}
                  style={index === clientRows.length - 1 && !ownerName ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}
                >
                  <Text style={styles.infoValueFull}>{row}</Text>
                </View>
              ))}
              {ownerName ? (
                <View style={[styles.infoRow, styles.infoRowLast]}>
                  <Text style={styles.infoValueFull}>{`${invoice.ownerRole === 'insured' ? t.insuredLine : invoice.ownerRole === 'client' ? t.vehicleOwnerLine : t.ownerLine}${locale === 'fr' ? '\u00a0:' : ':'} ${ownerName}`}</Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        {/* Garage QA report 18 Dec 2026 (RG14): the subject and the quote it comes from. */}
        {invoice.subject?.trim() || invoice.quoteNumber ? (
          <View style={styles.notesSection} wrap={false}>
            {invoice.subject?.trim() ? <Text style={styles.infoValueFull}>{`${t.subjectLine}${locale === 'fr' ? '\u00a0:' : ':'} ${invoice.subject.trim()}`}</Text> : null}
            {invoice.quoteNumber ? <Text style={styles.infoValueFull}>{`${t.quoteRef}${locale === 'fr' ? '\u00a0:' : ':'} ${invoice.quoteNumber}`}</Text> : null}
          </View>
        ) : null}

        <PdfVehicleBlock vehicle={invoice.vehicleSnapshot} locale={locale} />

        {/* M02/B4: custom fields printed on the PDF (omitted when empty: layout unchanged). */}
        {invoice.customFieldRows && invoice.customFieldRows.length > 0 ? (
          <View style={styles.notesSection} wrap={false}>
            <Text style={styles.sectionTitle}>{t.additionalInfo}</Text>
            {invoice.customFieldRows.map((row, index) => (
              <View
                key={`custom-field-${index}`}
                style={index === (invoice.customFieldRows?.length ?? 0) - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}
              >
                <Text style={styles.infoKey}>{row.label}</Text>
                <Text style={styles.infoValue}>{row.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {billing && (billing.projectNumber || billing.projectName) ? (
          <Text style={billingStyles.projectLine}>{`${billing.projectLabel || bt.project}: ${[billing.projectNumber, billing.projectName].filter(Boolean).join(' – ')}`}</Text>
        ) : null}
        {billing?.kind === 'credit_note' && billing.originalInvoiceNumber ? (
          <View style={styles.notesSection} wrap={false}>
            <Text style={billingStyles.creditRef}>{`${bt.creditNoteFor} ${formatInvoiceDisplayNumber(locale, billing.originalInvoiceNumber)}`}</Text>
            {billing.creditNoteReason ? <Text style={styles.notesText}>{`${bt.reason}: ${billing.creditNoteReason}`}</Text> : null}
          </View>
        ) : null}

        {billing && (billing.kind === 'progress' || billing.kind === 'final') && billing.progressLines.length > 0 ? (
          <ProgressTable billing={billing} locale={locale} />
        ) : (
        <View style={styles.linesSection}>
          <Text style={styles.sectionTitle}>{t.lineItems}</Text>
          <View style={styles.table}>
            <View style={styles.tableHeader} fixed>
              <Text style={[styles.cell, styles.colDesc]}>{t.colDesc}</Text>
              <Text style={[styles.cell, styles.colQty, styles.right]}>{t.colQty}</Text>
              <Text style={[styles.cell, styles.colUnit, styles.right]}>{t.colUnit}</Text>
              <Text style={[styles.cell, styles.colDiscount, styles.right]}>{t.colDiscount}</Text>
              <Text style={[styles.cell, styles.colVat, styles.right]}>{t.colVat}</Text>
              <Text style={[styles.cell, styles.colTotal, styles.right]}>{t.colTotal}</Text>
            </View>

            {isStructuredLineList(invoice.lineItems) ? (
              <StructuredLineRows lines={invoice.lineItems} styles={styles} locale={locale} formatPrice={linePrice} />
            ) : (
              invoice.lineItems.map((item, index) => {
              const isLast = index === invoice.lineItems.length - 1;
              if (item.lineType === 'free_text') {
                return (
                  <View
                    key={`${item.name}-${index}`}
                    wrap={false}
                    style={[
                      styles.freeTextRow,
                      ...(isLast ? [styles.rowLast] : []),
                    ]}
                  >
                    <Text style={styles.freeTextCell}>{item.name}</Text>
                  </View>
                );
              }
              return (
                <View
                  key={`${item.name}-${index}`}
                  wrap={false}
                  style={[
                    styles.tableRow,
                    ...(index % 2 === 1 ? [styles.rowAlt] : []),
                    ...(isLast ? [styles.rowLast] : []),
                  ]}
                >
                  <Text style={[styles.cell, styles.colDesc]}>{item.name}</Text>
                  <Text style={[styles.cell, styles.colQty, styles.right]}>{item.unit ? `${item.quantity} ${item.unit}` : item.quantity}</Text>
                  <Text style={[styles.cell, styles.colUnit, styles.right]}>{linePrice(item.baseUnitPriceExcludingTax)}</Text>
                  <Text style={[styles.cell, styles.colDiscount, styles.right]}>
                    {item.discountAmountExcludingTax > 0
                      ? `${item.discountPercentage.toFixed(2)}% (- ${formatPrice(item.discountAmountExcludingTax)})`
                      : '-'}
                  </Text>
                  <Text style={[styles.cell, styles.colVat, styles.right]}>{item.vatRate}%</Text>
                  <Text style={[styles.cell, styles.colTotal, styles.right]}>{linePrice(item.totalExcludingTax)}</Text>
                </View>
              );
            })
            )}
          </View>
        </View>
        )}

        {billing ? <AdvanceDeduction billing={billing} locale={locale} /> : null}

        <View style={billing?.advanceRecovery ? styles.financialRow : [styles.financialRow, styles.afterLines]} wrap={false} {...(amountInWords ? { minPresenceAhead: 40 } : {})}>
          {/* Client report 16 Dec 2026: no empty bordered box beside a credit note's totals (nothing to collect). */}
          {billing?.kind === 'credit_note' ? <View style={{ flex: 1 }} /> : (
          <View style={styles.paymentBox}>
            <View style={styles.paymentHeader}>
              <Text style={styles.paymentHeaderTitle}>{t.paymentSummary}</Text>
              <Text
                style={[
                  styles.statusBadge,
                  {
                    backgroundColor: statusPresentation.backgroundColor,
                    color: statusPresentation.color,
                  },
                ]}
              >
                {statusPresentation.label}
              </Text>
            </View>
            {/* R-03: the same total as the last line of the totals (late fees included): total − paid = balance. */}
            <View style={styles.paymentLine}>
              <Text style={styles.paymentLineLabel}>{t.totalDue}</Text>
              <Text style={styles.paymentLineAmount}>{formatPrice(grandTotalWithLateFees)}</Text>
            </View>
            {retainedAmount > 0 ? (
              <View style={styles.paymentLine}>
                <Text style={styles.paymentLineLabel}>{bt.retentionDueLater}</Text>
                <Text style={styles.paymentLineAmount}>{`- ${formatPrice(retainedAmount)}`}</Text>
              </View>
            ) : null}
            {creditedAmount > 0 ? (
              <View style={styles.paymentLine}>
                <Text style={styles.paymentLineLabel}>{t.creditedAmount}</Text>
                <Text style={styles.paymentLineAmount}>{`- ${formatPrice(creditedAmount)}`}</Text>
              </View>
            ) : null}
            <View style={styles.paymentLine}>
              <Text style={styles.paymentLineLabel}>{t.alreadyPaid}</Text>
              <Text style={styles.paymentLineAmount}>{totalPaidAmount > 0 ? `- ${formatPrice(totalPaidAmount)}` : formatPrice(0)}</Text>
            </View>
            <View style={[styles.balanceRow, { backgroundColor: remainingAmount > 0 ? '#fff7ed' : '#f0fdf4' }]}>
              <Text style={[styles.balanceLabel, { color: remainingAmount > 0 ? '#9a3412' : '#166534' }]}>{t.balanceDue}</Text>
              <Text style={[styles.balanceAmount, { color: remainingAmount > 0 ? '#9a3412' : '#166534' }]}>{formatPrice(remainingAmount)}</Text>
            </View>
            {paymentUrl ? <Link src={paymentUrl} style={styles.paymentLink}>{t.paymentLink}</Link> : null}
          </View>
          )}

          {billing ? <BillingTotals invoice={invoice} billing={billing} locale={locale} /> : (
          <View style={styles.totalsSection}>
            {showInvoiceDiscountRows(invoice) ? (
              <>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>{t.totalExcl}</Text>
                  <Text style={styles.totalValue}>{formatPrice(invoice.totalExcludingTaxBeforeDiscount)}</Text>
                </View>
                {lineDiscount > 0 ? (
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{t.totalDiscount}</Text>
                    <Text style={styles.totalValue}>- {formatPrice(lineDiscount)}</Text>
                  </View>
                ) : null}
                {globalDiscount > 0 ? (
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{(invoice.globalDiscountPercent ?? 0) > 0 ? `${t.globalDiscount} ${formatPdfPercent(invoice.globalDiscountPercent ?? 0, locale)}` : t.globalDiscount}</Text>
                    <Text style={styles.totalValue}>- {formatPrice(globalDiscount)}</Text>
                  </View>
                ) : null}
              </>
            ) : null}
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>{showInvoiceDiscountRows(invoice) ? t.totalNet : t.totalExcl}</Text>
              <Text style={styles.totalValue}>{formatPrice(invoice.totalExcludingTax)}</Text>
            </View>
            <PdfSupplySplit split={invoice.supplySplit} locale={locale} formatPrice={formatPrice} />
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>{t.totalVat}</Text>
              <Text style={styles.totalValue}>{formatPrice(invoice.totalVat)}</Text>
            </View>
            {lateFeeAmount > 0 ? (
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{t.lateFees}</Text>
                <Text style={styles.totalValue}>{formatPrice(lateFeeAmount)}</Text>
              </View>
            ) : null}
            <View style={[styles.totalRow, styles.grandTotal]}>
              <Text style={styles.totalLabel}>{t.totalIncl}</Text>
              <Text style={styles.totalValue}>{formatPrice(grandTotalWithLateFees)}</Text>
            </View>
          </View>
          )}
        </View>

        {amountInWords ? (
          <View style={styles.notesSection} wrap={false}>
            <Text style={billingStyles.amountInWords}>{amountInWords}</Text>
          </View>
        ) : null}

        {billing ? <ContractSummary billing={billing} locale={locale} /> : null}

        {payments.length > 0 ? (
          <View style={styles.supplementarySection}>
            <View style={styles.paymentHistorySection}>
              <Text style={styles.sectionTitle}>{t.paymentHistory}</Text>
              <View style={styles.paymentHistoryHeader}>
                <Text style={[styles.paymentCell, styles.payColDate]}>{t.paymentDate}</Text>
                <Text style={[styles.paymentCell, styles.payColMethod]}>{t.paymentMethod}</Text>
                <Text style={[styles.paymentCell, styles.payColType]}>{t.paymentType}</Text>
                <Text style={[styles.paymentCell, styles.payColAmount, styles.right]}>{t.paymentAmount}</Text>
              </View>
              {payments.map((payment, index) => (
                <View key={`${payment.method}-${payment.amount}-${index}`} style={styles.paymentHistoryRow}>
                  <Text style={[styles.paymentCell, styles.payColDate]}>{formatDateTime(payment.paidAt ?? payment.createdAt, locale)}</Text>
                  <Text style={[styles.paymentCell, styles.payColMethod]}>{payment.method ? paymentMethodLabel(payment.method, locale) : '-'}</Text>
                  <Text style={[styles.paymentCell, styles.payColType]}>{paymentTypeLabel(payment.type, locale)}</Text>
                  <Text style={[styles.paymentCell, styles.payColAmount, styles.right]}>{formatPrice(payment.amount)}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {invoice.notes && invoice.notes.length > SHORT_TEXT ? (
          <>
            <Text style={[styles.sectionTitle, { marginTop: 8 }]} minPresenceAhead={TITLE_PRESENCE}>{t.notes}</Text>
            <View style={styles.notesBox}>
              <Text style={styles.notesText}>{invoice.notes}</Text>
            </View>
          </>
        ) : invoice.notes ? (
          <View style={styles.notesSection} wrap={false}>
            <Text style={styles.sectionTitle}>{t.notes}</Text>
            <View style={styles.notesBox}>
              <Text style={styles.notesText}>{invoice.notes}</Text>
            </View>
          </View>
        ) : null}

        {/* v3 I17: the company's insurance (décennale, civil liability) and qualifications, when set. */}
        {insurance.lines.length > 0 ? (
          <View style={styles.legalSection} wrap={false}>
            <Text style={styles.legalTitle}>{insurance.title}</Text>
            {insurance.lines.map((line) => (
              <Text key={line} style={styles.legalText}>
                {line}
              </Text>
            ))}
          </View>
        ) : null}

        {/* M02/B4: company document texts (B6), printed only when provided. R-02: small print under a rule. */}
        {invoice.legalMentions ? (
          <View style={styles.legalSection} wrap={invoice.legalMentions.length > SHORT_TEXT}>
            <Text style={styles.legalTitle}>{t.legalMentions}</Text>
            <Text style={styles.legalText}>{invoice.legalMentions}</Text>
          </View>
        ) : null}

        {/* A long company footer text stays in the page flow; a short one is repeated in the footer of every page. */}
        {invoice.footerText && !shortFooterText ? (
          <View style={styles.legalSection} wrap={invoice.footerText.length > SHORT_TEXT}>
            <Text style={styles.legalText}>{invoice.footerText}</Text>
          </View>
        ) : null}

        <PdfPageFooter
          identifiers={[
            [t.vat, company?.vatNumber],
            [t.matricule, company?.matriculeNumber],
            [t.rcs, company?.rcsNumber],
            [t.businessAuthorization, company?.businessAuthorizationNumber],
          ]}
          notes={[shortFooterText]}
          documentNumber={displayInvoiceNumber}
          pageLabel={t.page}
          locale={locale}
          inset={PAGE_INSET}
        />
      </Page>
    </Document>
  );
}
