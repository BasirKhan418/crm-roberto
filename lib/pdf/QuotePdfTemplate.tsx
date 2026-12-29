import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
} from '@react-pdf/renderer';
import { PdfLogo } from '@/lib/pdf/PdfLogo';
import { PdfSupplySplit } from '@/lib/pdf/PdfSupplySplit';
import { PdfVehicleBlock } from '@/lib/pdf/PdfVehicleBlock';
import type { SupplySplit } from '@/lib/vehicles/supply-split';
import type { VehicleSnapshot } from '@/lib/vehicles/format';
import { insuranceLines } from '@/lib/pdf/company-data';
import { PDF_FOOTER_NOTE_MAX, PDF_PAGE_FOOTER_RESERVE, PdfPageFooter, pdfPageFooterReserve } from '@/lib/pdf/PdfPageFooter';
import { formatPdfPercent } from '@/lib/pdf/pdf-format';
import { StructuredLineRows } from '@/lib/pdf/StructuredLineRows';
import { vatOfCents } from '@/lib/money';
import { quoteExpiryDate, scheduleAmounts } from '@/lib/quotes/terms';
import { isStructuredLineList } from '@/lib/quote-calculations';
import { hasStructuredAddress } from '@/lib/address';
import type { AddressDetails as SharedAddressDetails } from '@/lib/address';
import { withClientWord } from '@/lib/terminology-client';

/** Kept on the data for callers; v3 I27: the PDF no longer prints it (only « Signé le … » once signed). */
type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'refused' | 'rejected';

type QuoteAddressDetails = SharedAddressDetails;

export interface QuotePdfCompany {
  companyName?: string;
  ownerName?: string;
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
  /** Client report 16 Dec 2026: printed as « BIC : … » under the IBAN when the profile has one. */
  bic?: string | null;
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

interface QuoteLineItem {
  name: string;
  quantity: number;
  baseUnitPriceExcludingTax: number;
  unitPriceExcludingTax: number;
  discountPercentage: number;
  vatRate: number;
  totalExcludingTaxBeforeDiscount: number;
  discountAmountExcludingTax: number;
  totalExcludingTax: number;
  vatAmount: number;
  totalIncludingTax: number;
  lineType?: 'catalog' | 'custom' | 'free_text' | 'item' | null;
  /** M04/B1: structure (absent on legacy lines). */
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
  /** Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price. */
  mention?: string | null;
}

export interface QuotePdfQuote {
  /** M02/B4: custom field values printed under the parties block (already formatted, definition order). */
  customFieldRows?: { label: string; value: string }[];
  /** Garage sector: the vehicle printed under the parties, and parts / labour under the net total. */
  vehicleSnapshot?: VehicleSnapshot | null;
  supplySplit?: SupplySplit | null;
  /** M02/B4+B6: company legal mentions, printed only when provided. */
  legalMentions?: string | null;
  /** M02/B4+B6: company footer text, printed only when provided. */
  footerText?: string | null;
  /** M02/B6: company quote introduction text, printed above the lines only when provided. */
  introText?: string | null;
  /** The company's word for "client", when it uses another one. */
  clientTerm?: { one: string; other: string } | null;
  quoteNumber: string;
  date: string | Date;
  status: QuoteStatus;
  clientSnapshot: {
    fullName: string;
    companyName?: string | null;
    address?: string | null;
    addressDetails?: QuoteAddressDetails | null;
    email?: string | null;
    phone?: string | null;
    vatNumber?: string | null;
    /** Garage report 18 Dec 2026 (FG1): « À l'attention de M. Jean Dupont, Gestionnaire de flotte » (company clients). */
    attention?: string | null;
  };
  lineItems: QuoteLineItem[];
  totalExcludingTaxBeforeDiscount: number;
  totalDiscountExcludingTax: number;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  /** Client report 17 Dec 2026 B3/B4: overall discount (0 / missing = none), Σ line net and the VAT per rate. */
  globalDiscountPercent?: number | null;
  globalDiscountExcludingTax?: number | null;
  linesExcludingTax?: number | null;
  vatByRate?: Array<{ rate: number; base: number; vat: number }> | null;
  signedStatus?: 'not_signed' | 'signed';
  signedAt?: string | Date | null;
  signatureDataUrl?: string | null;
  /** v3 I26: the signer's typed name, capacity and the "Lu et approuvé" mention. */
  signerName?: string | null;
  signerRole?: string | null;
  approvalText?: string | null;
  notes?: string | null;
  paymentTerms?: string | null;
  validityDays?: number;
  /** v3 I27: terms of the work, printed only when set. */
  subject?: string | null;
  siteAddress?: string | null;
  tenderReference?: string | null;
  tenderLot?: string | null;
  leadTime?: string | null;
  generalContractor?: { name?: string | null } | null;
  plannedStartDate?: string | Date | null;
  plannedEndDate?: string | Date | null;
  paymentSchedule?: Array<{ label: string; percent: number }>;
  retentionPercent?: number;
  retentionMonths?: number;
  billToSnapshot?: QuotePdfQuote['clientSnapshot'] | null;
  /** v3 I27: the company's general terms (CGV), appended; the CGV sentence is printed only with them. */
  termsText?: string | null;
}

interface QuotePdfTemplateProps {
  quote: QuotePdfQuote;
  company: QuotePdfCompany | null;
  locale?: 'en' | 'fr';
}

const translations = {
  en: {
    quote: 'QUOTE',
    date: 'Date',
    status: 'Status',
    issuerInfo: 'Issuer',
    clientInfo: 'Client',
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
    // Client report 16 Dec 2026: the sender's bank details carry their labels.
    bankLabel: 'Bank:',
    ibanLabel: 'IBAN:',
    bicLabel: 'BIC:',
    legalIdentifier: 'Legal ID',
    lineItems: 'Line Items',
    colDesc: 'Description',
    colQty: 'Qty',
    colUnit: 'Unit excl.',
    colVat: 'VAT %',
    colTotal: 'Total HT (net)',
    discount: 'Discount',
    globalDiscount: 'Overall discount',
    totalNet: 'Total excl. tax (net)',
    totalExcl: 'Total excl. tax',
    totalVat: 'VAT',
    totalIncl: 'Total incl. tax',
    notes: 'Notes / Conditions',
    additionalInfo: 'Additional information',
    legalMentions: 'Legal mentions',
    agreementTitle: 'GOOD FOR AGREEMENT',
    clientNameLabel: 'Client name:',
    dateLabel: 'Date:',
    signatureLabel: 'Signature',
    tncText1: 'By signing this quote, the client acknowledges having read and accepted the',
    tncLink: 'general terms and conditions (T&C)',
    tncText2: 'in force.',
    page: 'Page',
    vatPrefix: 'VAT:',
    statusDraft: 'DRAFT',
    statusSent: 'SENT',
    statusAccepted: 'ACCEPTED',
    statusRefused: 'REFUSED',
    statusRejected: 'REJECTED',
    validUntil: 'Valid until',
    signedOn: 'Signed on',
    work: 'Work',
    subject: 'Subject',
    tenderReference: 'Tender ref.',
    tenderLot: 'Lot',
    leadTime: 'Lead time',
    generalContractor: 'General contractor',
    siteAddress: 'Site address',
    plannedDates: 'Planned dates',
    datesFrom: 'from',
    datesTo: 'to',
    billTo: 'Bill to',
    conditions: 'Terms',
    paymentTerms: 'Payment',
    schedule: 'Payment schedule',
    scheduleStep: 'Step',
    scheduleShare: 'Share',
    scheduleAmount: 'Amount incl. VAT',
    retention: 'Retention',
    retentionReleased: 'released after',
    months: 'months',
    validity: 'Validity',
    colUnitName: 'Unit',
    colDiscountShort: 'Disc.',
    terms: 'General terms and conditions',
    signedBy: 'Signed by',
    approvalDefault: 'Read and approved, good for agreement',
  },
  fr: {
    quote: 'DEVIS',
    date: 'Date',
    status: 'Statut',
    issuerInfo: '\u00c9metteur',
    clientInfo: 'Client',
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
    bankLabel: 'Banque\u00a0:',
    ibanLabel: 'IBAN\u00a0:',
    bicLabel: 'BIC\u00a0:',
    legalIdentifier: 'Identifiant légal',
    lineItems: 'Lignes du devis',
    colDesc: 'Description',
    colQty: 'Qt\u00e9',
    colUnit: 'Prix unit. HT',
    colVat: 'TVA %',
    colTotal: 'Total HT net',
    discount: 'Remise',
    globalDiscount: 'Remise globale',
    totalNet: 'Total HT (net)',
    totalExcl: 'Total HT',
    totalVat: 'TVA',
    totalIncl: 'Total TTC',
    notes: 'Notes / Conditions',
    additionalInfo: 'Informations complémentaires',
    legalMentions: 'Mentions légales',
    agreementTitle: 'BON POUR ACCORD',
    clientNameLabel: 'Nom du client\u00a0:',
    dateLabel: 'Date\u00a0:',
    signatureLabel: 'Signature',
    tncText1: 'En signant ce devis, le client reconna\u00eet accepter les',
    tncLink: 'conditions g\u00e9n\u00e9rales de vente (CGV)',
    tncText2: 'en vigueur.',
    page: 'Page',
    vatPrefix: 'TVA\u00a0:',
    statusDraft: 'BROUILLON',
    statusSent: 'ENVOY\u00c9',
    statusAccepted: 'ACCEPT\u00c9',
    statusRefused: 'REFUS\u00c9',
    statusRejected: 'REFUS\u00c9 (CLIENT)',
    validUntil: "Valable jusqu'au",
    signedOn: 'Sign\u00e9 le',
    work: 'Travaux',
    subject: 'Objet',
    tenderReference: "R\u00e9f. appel d'offres",
    tenderLot: 'Lot',
    leadTime: "D\u00e9lai d'ex\u00e9cution",
    generalContractor: 'Entreprise g\u00e9n\u00e9rale',
    siteAddress: 'Adresse du chantier',
    plannedDates: 'Dates pr\u00e9vues',
    datesFrom: 'du',
    datesTo: 'au',
    billTo: 'Facturer \u00e0',
    conditions: 'Conditions',
    paymentTerms: 'Paiement',
    schedule: '\u00c9ch\u00e9ancier de paiement',
    scheduleStep: '\u00c9tape',
    scheduleShare: 'Part',
    scheduleAmount: 'Montant TTC',
    retention: 'Retenue de garantie',
    retentionReleased: 'lib\u00e9r\u00e9e apr\u00e8s',
    months: 'mois',
    validity: 'Validit\u00e9',
    colUnitName: 'Unit\u00e9',
    colDiscountShort: 'Remise',
    terms: 'Conditions g\u00e9n\u00e9rales de vente',
    signedBy: 'Sign\u00e9 par',
    approvalDefault: 'Lu et approuv\u00e9, bon pour accord',
  },
} as const;

const PAGE_INSET = 40;
/** v3 I27: room the totals need after the last line; with less, the last line moves to the next page with them. */
const TOTALS_PRESENCE = 120;
/**
 * Client report 17 Dec 2026 (R6): the blocks printed before the « Bon pour accord » no longer ask for 200 pt of room
 * after themselves (AGREEMENT_PRESENCE) and the conditions and notes may break across pages: together they pushed
 * whole blocks to the next page and left large blank gaps. Only the signature block stays unbreakable; a section
 * title keeps at least its first row with it (TITLE_PRESENCE).
 */
const TITLE_PRESENCE = 44;
/**
 * Client list 23 Dec 2026 §2: the « Bon pour accord » never ends up alone on the last page. Only a SHORT block just
 * before it moves with it (a long one would leave the blank gap of report R6).
 */
const AGREEMENT_PRESENCE = 167;
const SHORT_NOTES = 400;

const styles = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: '#0f172a',
    paddingTop: 26,
    paddingBottom: PDF_PAGE_FOOTER_RESERVE,
    paddingHorizontal: PAGE_INSET,
    backgroundColor: '#ffffff',
  },
  topHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    marginBottom: 8,
  },
  quoteIdentityCard: {
    width: '48%',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: '#f8fafc',
  },
  quoteTitle: {
    fontSize: 9,
    letterSpacing: 1.5,
    color: '#475569',
    marginBottom: 2,
  },
  quoteNumber: {
    fontSize: 18,
    fontWeight: 700,
    color: '#0b1f5d',
    marginBottom: 4,
  },
  quoteMetaRow: {
    flexDirection: 'row',
    gap: 16,
  },
  quoteMetaCol: {
    flex: 1,
    gap: 2,
  },
  partySection: {
    marginBottom: 8,
  },
  partyRow: {
    flexDirection: 'row',
    gap: 12,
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
  // No bottom margin on the block of the lines and totals: react-pdf counts it as room the block needs, so a quote
  // whose totals just fitted the page was moved to the next one as a whole and left the first page nearly empty
  // (client report 27 Dec 2026). A separate spacer follows it.
  section: {
    marginBottom: 0,
  },
  afterLines: {
    height: 10,
  },
  sectionCompact: {
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 9,
    fontWeight: 700,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: '#334155',
    marginBottom: 4,
  },
  partyBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#ffffff',
    gap: 0,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingVertical: 2,
  },
  infoRowLast: {
    borderBottomWidth: 0,
  },
  infoKey: {
    width: '28%',
    color: '#64748b',
    fontSize: 9,
  },
  infoValue: {
    width: '72%',
    textAlign: 'right',
    color: '#0f172a',
    fontSize: 10,
  },
  infoValueFull: {
    width: '100%',
    textAlign: 'left',
    color: '#0f172a',
    fontSize: 10,
  },
  table: {
    borderTopWidth: 1,
    borderTopColor: '#cbd5e1',
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#e2e8f0',
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    minHeight: 22,
    alignItems: 'center',
  },
  tableRow: {
    flexDirection: 'row',
    minHeight: 22,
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
  freeTextRow: {
    flexDirection: 'row',
    minHeight: 20,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#f1f5f9',
  },
  freeTextCell: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    fontSize: 9,
    fontStyle: 'italic',
    color: '#475569',
    width: '100%',
  },
  cell: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    fontSize: 9,
  },
  colDesc: { width: '33%' },
  colQty: { width: '8%' },
  colUnitName: { width: '8%' },
  colUnit: { width: '14%' },
  // Client report 27 Dec 2026 (BUG-03): « 12,50 % » and « 100 % » fit on one line (8 % of the width was too narrow).
  colDiscount: { width: '10%' },
  // Wide enough for « TVA % » on one line next to the unit column (v3 I27).
  colVat: { width: '9%' },
  colTotal: { width: '18%' },
  right: {
    textAlign: 'right',
  },
  totalsSection: {
    marginTop: 8,
    alignSelf: 'flex-end',
    width: '46%',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    overflow: 'hidden',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 4,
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
  notesBox: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  notesText: {
    fontSize: 9,
    lineHeight: 1.4,
    color: '#334155',
  },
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
  agreementSection: {
    marginTop: 8,
    marginBottom: 0,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    paddingTop: 8,
  },
  agreementTitle: {
    fontSize: 9,
    fontWeight: 700,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: '#334155',
    marginBottom: 5,
  },
  // Client report 17 Dec 2026 (R5): a wide frame for a readable signature. Client report 27 Dec 2026 (pagination): the
  // name and the date sit at the left of the signature instead of above it, so the block is 40 pt lower and the
  // signature keeps its size.
  agreementBox: {
    width: '100%',
    flexDirection: 'row',
    gap: 14,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: '#ffffff',
  },
  agreementFields: {
    width: '34%',
  },
  agreementLabel: {
    fontSize: 8,
    color: '#64748b',
    marginBottom: 0,
  },
  // Client report 17 Dec 2026 (R4): the « Nom du client » label was red; it is now a neutral dark grey.
  agreementLabelClient: {
    color: '#334155',
  },
  agreementInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 6,
  },
  agreementInlineLine: {
    flex: 1,
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    borderStyle: 'dashed',
    height: 8,
  },
  agreementInlineValue: {
    flex: 1,
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    borderStyle: 'dashed',
    minHeight: 10,
    fontSize: 9,
    color: '#0f172a',
    textAlign: 'left',
    paddingTop: 1,
  },
  // Client report 16 Dec 2026: room for a readable signature (it was 30 pt high).
  // Client report 17 Dec 2026 (R5): taller again (80 → 120 pt) and the drawn signature fills the whole frame (the
  // image is the full width and height of the box, scaled with objectFit contain; its blank edges are trimmed when
  // the signature is saved, see lib/signature/trim-canvas.ts).
  signatureBox: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 4,
    borderStyle: 'dashed',
    flex: 1,
    height: 120,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 4,
  },
  signatureImage: {
    width: '100%',
    height: '100%',
    objectFit: 'contain',
  },
  // The « Lu et approuvé » mention, inside the frame under the name and the date, in the text colour.
  approvalText: {
    marginTop: 6,
    fontSize: 8.5,
    lineHeight: 1.35,
    color: '#0f172a',
  },
  signatureBoxHint: {
    fontSize: 8,
    color: '#94a3b8',
    fontStyle: 'italic',
  },
  tncRow: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 3,
  },
  tncText: {
    fontSize: 8,
    color: '#dc2626',
  },
  tncLink: {
    fontSize: 8,
    color: '#dc2626',
    textDecoration: 'none',
  },
});

function formatDate(dateValue: string | Date): string {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  return `${day}/${month}/${year}`;
}

function formatPrice(cents: number): string {
  const value = (cents || 0) / 100;
  const [intPart, decPart] = value.toFixed(2).split('.');
  // Manual thousands separator using a plain space (avoids U+202F rendering as '/' in PDF)
  const intFormatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${intFormatted},${decPart} €`;
}


/** v3 I27: the work rows printed under the parties (subject, site address, dates, bill-to); empty rows are left out. */
export function quoteWorkRows(quote: QuotePdfQuote, t: { subject: string; generalContractor?: string; leadTime?: string; tenderReference: string; tenderLot: string; siteAddress: string; plannedDates: string; datesFrom: string; datesTo: string; billTo: string }): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  if (hasContent(quote.subject)) rows.push({ label: t.subject, value: quote.subject.trim() });
  if (hasContent(quote.generalContractor?.name)) rows.push({ label: t.generalContractor ?? '', value: String(quote.generalContractor?.name).trim() });
  if (hasContent(quote.tenderReference)) rows.push({ label: t.tenderReference, value: quote.tenderReference.trim() });
  if (hasContent(quote.tenderLot)) rows.push({ label: t.tenderLot, value: quote.tenderLot.trim() });
  if (hasContent(quote.leadTime)) rows.push({ label: t.leadTime ?? '', value: quote.leadTime.trim() });
  if (hasContent(quote.siteAddress)) rows.push({ label: t.siteAddress, value: quote.siteAddress.trim() });
  const start = quote.plannedStartDate ? formatDate(quote.plannedStartDate) : '';
  const end = quote.plannedEndDate ? formatDate(quote.plannedEndDate) : '';
  if (start || end) rows.push({ label: t.plannedDates, value: [start ? `${t.datesFrom} ${start}` : '', end ? `${t.datesTo} ${end}` : ''].filter(Boolean).join(' ') });
  if (quote.billToSnapshot) {
    const address = resolveAddressDisplay(quote.billToSnapshot.addressDetails, quote.billToSnapshot.address);
    rows.push({ label: t.billTo, value: [quote.billToSnapshot.fullName, address !== '-' ? address.replace(/\n/g, ', ') : ''].filter(Boolean).join(', ') });
  }
  return rows;
}

/** Client list 23 Dec 2026 §2: the payment schedule, one row per step with its amount incl. VAT. */
export function quoteScheduleRows(quote: Pick<QuotePdfQuote, 'paymentSchedule' | 'totalIncludingTax'>, locale: 'en' | 'fr'): Array<{ label: string; percent: string; amount: string }> {
  const steps = (quote.paymentSchedule ?? []).filter((step) => step.percent > 0);
  const amounts = scheduleAmounts(quote.totalIncludingTax, steps.map((step) => step.percent));
  return steps.map((step, index) => ({ label: hasContent(step.label) ? step.label.trim() : String(index + 1), percent: formatPdfPercent(step.percent, locale), amount: formatPrice(amounts[index]) }));
}

/** v3 I27: payment terms, retention and validity printed after the totals; empty rows are left out. */
export function quoteConditionRows(
  quote: QuotePdfQuote,
  locale: 'en' | 'fr',
  t: { paymentTerms: string; retention: string; retentionReleased: string; months: string; validity: string; validUntil: string }
): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  if (hasContent(quote.paymentTerms)) rows.push({ label: t.paymentTerms, value: quote.paymentTerms.trim() });
  if ((quote.retentionPercent ?? 0) > 0) {
    rows.push({ label: t.retention, value: `${formatPdfPercent(quote.retentionPercent ?? 0, locale)}, ${t.retentionReleased} ${quote.retentionMonths ?? 12} ${t.months}` });
  }
  const validUntil = quoteExpiryDate(quote.date, quote.validityDays);
  rows.push({ label: t.validity, value: `${t.validUntil} ${formatDate(validUntil)}` });
  return rows;
}

/**
 * The VAT of the totals block, one entry per rate (ascending). Client list 23 Dec 2026 §2: `vatByRate` is the quote's
 * own breakdown and adds up to its VAT; without it, the VAT is computed once per rate on the priced articles.
 */
export function quoteVatRows(quote: { vatByRate?: QuotePdfQuote['vatByRate']; lineItems: ReadonlyArray<Pick<QuoteLineItem, 'kind' | 'lineType' | 'vatRate' | 'totalExcludingTax'>> }): Array<{ rate: number; vatAmount: number }> {
  if (quote.vatByRate?.length) return quote.vatByRate.map((row) => ({ rate: row.rate, vatAmount: row.vat }));
  const byRate = new Map<number, number>();
  for (const line of quote.lineItems) {
    if ((line.kind ?? 'item') !== 'item' || line.lineType === 'free_text' || !(line.totalExcludingTax > 0)) continue;
    const rate = Number.isFinite(line.vatRate) ? Math.round(line.vatRate * 100) / 100 : 0;
    byRate.set(rate, (byRate.get(rate) ?? 0) + line.totalExcludingTax);
  }
  return [...byRate.entries()].sort(([a], [b]) => a - b).map(([rate, base]) => ({ rate, vatAmount: vatOfCents(base, rate) }));
}

function notEmpty(value?: string | null): string {
  return value && value.trim() ? value : '-';
}

function hasContent(value?: string | null): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function compactValueRows(fields: Array<{ value?: string | null; always?: boolean }>): string[] {
  return fields
    .filter((field) => field.always || hasContent(field.value))
    .map((field) => (field.always ? notEmpty(field.value) : field.value!.trim()));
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

/**
 * Formats a structured address (from separate fields) into a combined display string.
 * Line 1: street number + street name
 * Line 2: postal code + city + country
 */
function formatStructuredAddressPdf(details?: QuoteAddressDetails | null): string {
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
function resolveAddressDisplay(details?: QuoteAddressDetails | null, legacyAddress?: string | null): string {
  if (hasStructuredAddress(details)) {
    return formatStructuredAddressPdf(details);
  }
  return combineAddressLines(splitAddressLines(legacyAddress));
}

export function QuotePdfTemplate({ quote, company, locale = 'en' }: QuotePdfTemplateProps) {
  const t = withClientWord(translations[locale], quote.clientTerm, locale);
  const quoteFooterText = quote.footerText?.trim() ?? '';
  const shortFooterText = quoteFooterText && quoteFooterText.length <= PDF_FOOTER_NOTE_MAX ? quoteFooterText : null;
  const isSigned = quote.signedStatus === 'signed';
  const signedClientName = isSigned ? notEmpty(quote.signerName || quote.clientSnapshot.fullName) : '';
  const signedDate = isSigned && quote.signedAt ? formatDate(quote.signedAt) : '';
  const signatureDataUrl = isSigned ? quote.signatureDataUrl ?? null : null;
  const issuerAddressDetails = company
    ? { streetNumber: company.streetNumber, streetName: company.streetName, postalCode: company.postalCode, city: company.city, country: company.country }
    : null;
  const issuerAddress = resolveAddressDisplay(issuerAddressDetails, company?.address);
  const clientAddress = resolveAddressDisplay(
    quote.clientSnapshot.addressDetails,
    quote.clientSnapshot.address
  );
  // v3 I27: empty sender lines are left out (no "-" rows).
  const issuerRows = compactValueRows([
    { value: company?.companyName || company?.ownerName, always: true },
    { value: issuerAddress === '-' ? null : issuerAddress },
    { value: company?.phone },
    { value: company?.businessEmail },
    { value: hasContent(company?.bankName) ? `${t.bankLabel} ${company!.bankName!.trim()}` : null },
    { value: hasContent(company?.iban) ? `${t.ibanLabel} ${company!.iban!.trim()}` : null },
    { value: hasContent(company?.bic) ? `${t.bicLabel} ${company!.bic!.trim()}` : null },
  ]);
  const workRows = quoteWorkRows(quote, t);
  const conditionRows = quoteConditionRows(quote, locale, t);
  // Client report 17 Dec 2026 B3/B4: with an overall discount the VAT is computed per rate on the discounted base.
  const globalDiscount = Math.max(0, quote.globalDiscountExcludingTax ?? 0);
  const vatRows = quoteVatRows(quote);
  const scheduleRows = quoteScheduleRows(quote, locale);
  const lineDiscount = Math.max(0, quote.totalDiscountExcludingTax - globalDiscount);
  const hasDiscount = lineDiscount > 0;
  const hasTerms = hasContent(quote.termsText);
  const insurance = insuranceLines(company, locale);
  const shortNotes = hasContent(quote.notes) && quote.notes.length <= SHORT_NOTES && quote.notes.split('\n').length <= 8;
  // The block printed just before the « Bon pour accord ».
  const lastBlock =
    hasTerms || (quoteFooterText && !shortFooterText) ? 'text' : quote.legalMentions ? 'legal' : insurance.lines.length > 0 ? 'insurance' : quote.notes ? 'notes' : 'conditions';
  const clientRows = compactValueRows([
    { value: quote.clientSnapshot.fullName, always: true },
    { value: quote.clientSnapshot.attention },
    { value: clientAddress, always: true },
    { value: quote.clientSnapshot.phone },
    { value: quote.clientSnapshot.email },
  ]);

  return (
    <Document>
      <Page size="A4" style={[styles.page, { paddingBottom: pdfPageFooterReserve(shortFooterText) }]}>
        <View style={styles.topHeader}>
          <PdfLogo logoUrl={company?.logoUrl} companyName={company?.companyName || company?.ownerName} />

          <View style={styles.quoteIdentityCard}>
            <Text style={styles.quoteTitle}>{t.quote}</Text>
            <Text style={styles.quoteNumber}>{quote.quoteNumber}</Text>
            <View style={styles.quoteMetaRow}>
              <View style={styles.quoteMetaCol}>
                <Text style={styles.label}>{t.date}</Text>
                <Text style={styles.value}>{formatDate(quote.date)}</Text>
              </View>
              <View style={styles.quoteMetaCol}>
                <Text style={styles.label}>{isSigned && signedDate ? t.signedOn : t.validUntil}</Text>
                <Text style={styles.value}>
                  {isSigned && signedDate ? signedDate : formatDate(quoteExpiryDate(quote.date, quote.validityDays))}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.partySection} wrap={false}>
          <View style={styles.partyRow}>
            <View style={styles.partyBox}>
              <Text style={styles.sectionTitle}>{t.issuerInfo}</Text>
              {issuerRows.map((value, index) => (
                <View
                  key={`issuer-${index}`}
                  style={index === issuerRows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}
                >
                  <Text style={styles.infoValueFull}>{value}</Text>
                </View>
              ))}
            </View>

            <View style={styles.partyBox}>
              <Text style={styles.sectionTitle}>{t.clientInfo}</Text>
              {clientRows.map((value, index) => (
                <View
                  key={`client-${index}`}
                  style={index === clientRows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}
                >
                  <Text style={styles.infoValueFull}>{value}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>

        {workRows.length > 0 ? (
          <View style={styles.sectionCompact} wrap={false}>
            <Text style={styles.sectionTitle}>{t.work}</Text>
            {workRows.map((row, index) => (
              <View key={`work-${index}`} style={index === workRows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}>
                <Text style={styles.infoKey}>{row.label}</Text>
                <Text style={[styles.infoValue, { textAlign: 'left' }]}>{row.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <PdfVehicleBlock vehicle={quote.vehicleSnapshot} locale={locale} />

        {/* M02/B4: custom fields printed on the PDF (omitted when empty: layout unchanged). */}
        {quote.customFieldRows && quote.customFieldRows.length > 0 ? (
          <View style={styles.sectionCompact} wrap={false}>
            <Text style={styles.sectionTitle}>{t.additionalInfo}</Text>
            {quote.customFieldRows.map((row, index) => (
              <View
                key={`custom-field-${index}`}
                style={index === (quote.customFieldRows?.length ?? 0) - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}
              >
                <Text style={styles.infoKey}>{row.label}</Text>
                <Text style={styles.infoValue}>{row.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* M02/B6: company quote introduction (omitted when empty: layout unchanged). */}
        {quote.introText ? (
          <View style={styles.sectionCompact} wrap={false}>
            <Text style={styles.notesText}>{quote.introText}</Text>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t.lineItems}</Text>
          <View style={styles.table}>
            <View style={styles.tableHeader} fixed>
              <Text style={[styles.cell, styles.colDesc]}>{t.colDesc}</Text>
              <Text style={[styles.cell, styles.colQty, styles.right]}>{t.colQty}</Text>
              <Text style={[styles.cell, styles.colUnitName]}>{t.colUnitName}</Text>
              <Text style={[styles.cell, styles.colUnit, styles.right]}>{t.colUnit}</Text>
              <Text style={[styles.cell, styles.colDiscount, styles.right]}>{t.colDiscountShort}</Text>
              <Text style={[styles.cell, styles.colVat, styles.right]}>{t.colVat}</Text>
              <Text style={[styles.cell, styles.colTotal, styles.right]}>{t.colTotal}</Text>
            </View>

            {isStructuredLineList(quote.lineItems) ? (
              <StructuredLineRows
                lines={quote.lineItems}
                styles={styles}
                locale={locale}
                formatPrice={formatPrice}
                lastRowPresenceAhead={TOTALS_PRESENCE}
              />
            ) : (
              quote.lineItems.map((item, index) => {
              const isLast = index === quote.lineItems.length - 1;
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
                  minPresenceAhead={isLast ? TOTALS_PRESENCE : undefined}
                  style={[
                    styles.tableRow,
                    ...(index % 2 === 1 ? [styles.rowAlt] : []),
                    ...(isLast ? [styles.rowLast] : []),
                  ]}
                >
                  <Text style={[styles.cell, styles.colDesc]}>
                    {item.name}
                  </Text>
                  <Text style={[styles.cell, styles.colQty, styles.right]}>{item.quantity}</Text>
                  <Text style={[styles.cell, styles.colUnitName]}>{item.unit ?? ''}</Text>
                  <Text style={[styles.cell, styles.colUnit, styles.right]}>{formatPrice(item.baseUnitPriceExcludingTax)}</Text>
                  <Text style={[styles.cell, styles.colDiscount, styles.right]}>
                    {item.discountAmountExcludingTax > 0 ? formatPdfPercent(item.discountPercentage, locale) : '\u2014'}
                  </Text>
                  <Text style={[styles.cell, styles.colVat, styles.right]}>{formatPdfPercent(item.vatRate, locale)}</Text>
                  <Text style={[styles.cell, styles.colTotal, styles.right]}>{formatPrice(item.totalExcludingTax)}</Text>
                </View>
              );
            })
            )}

            {/* v3 I27: the totals share the rows' parent, so the last row moves with them (minPresenceAhead). */}
            <View style={styles.totalsSection} wrap={false}>
              {hasDiscount ? (
                <>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{t.totalExcl}</Text>
                    <Text style={styles.totalValue}>{formatPrice(quote.totalExcludingTaxBeforeDiscount)}</Text>
                  </View>
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{t.discount}</Text>
                    <Text style={styles.totalValue}>- {formatPrice(lineDiscount)}</Text>
                  </View>
                </>
              ) : null}
              {globalDiscount > 0 ? (
                <>
                  {/* Client report 17 Dec 2026 B3/B4: Total HT · Remise globale 3 % · Total HT net · TVA · TTC. */}
                  {hasDiscount ? null : (
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>{t.totalExcl}</Text>
                      <Text style={styles.totalValue}>{formatPrice(quote.linesExcludingTax ?? quote.totalExcludingTax + globalDiscount)}</Text>
                    </View>
                  )}
                  <View style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{`${t.globalDiscount} ${formatPdfPercent(quote.globalDiscountPercent ?? 0, locale)}`}</Text>
                    <Text style={styles.totalValue}>- {formatPrice(globalDiscount)}</Text>
                  </View>
                </>
              ) : null}
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{hasDiscount || globalDiscount > 0 ? t.totalNet : t.totalExcl}</Text>
                <Text style={styles.totalValue}>{formatPrice(quote.totalExcludingTax)}</Text>
              </View>
              <PdfSupplySplit split={quote.supplySplit} locale={locale} formatPrice={formatPrice} />
              {/* Client report 16 Dec 2026: « TVA 17 % », one line per rate. */}
              {vatRows.length > 0 ? (
                vatRows.map((row) => (
                  <View key={`vat-${row.rate}`} style={styles.totalRow}>
                    <Text style={styles.totalLabel}>{`${t.totalVat} ${formatPdfPercent(row.rate, locale)}`}</Text>
                    <Text style={styles.totalValue}>{formatPrice(row.vatAmount)}</Text>
                  </View>
                ))
              ) : (
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>{t.totalVat}</Text>
                  <Text style={styles.totalValue}>{formatPrice(quote.totalVat)}</Text>
                </View>
              )}
              <View style={[styles.totalRow, styles.grandTotal]}>
                <Text style={styles.totalLabel}>{t.totalIncl}</Text>
                <Text style={styles.totalValue}>{formatPrice(quote.totalIncludingTax)}</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.afterLines} />

        {scheduleRows.length > 0 ? (
          <>
            {/* A title directly on the page: inside its block, react-pdf cannot move it to the next page with its rows. */}
            <Text style={styles.sectionTitle} minPresenceAhead={scheduleRows.length > 12 ? TITLE_PRESENCE : 30 + scheduleRows.length * 20}>{t.schedule}</Text>
            <View style={styles.sectionCompact} wrap={scheduleRows.length > 12}>
              <View style={styles.infoRow} wrap={false}>
                <Text style={[styles.infoKey, { width: '56%' }]}>{t.scheduleStep}</Text>
                <Text style={[styles.infoKey, { width: '16%', textAlign: 'right' }]}>{t.scheduleShare}</Text>
                <Text style={[styles.infoKey, { width: '28%', textAlign: 'right' }]}>{t.scheduleAmount}</Text>
              </View>
              {scheduleRows.map((row, index) => (
                <View key={`schedule-${index}`} wrap={false} style={index === scheduleRows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}>
                  <Text style={[styles.infoValue, { width: '56%', textAlign: 'left' }]}>{row.label}</Text>
                  <Text style={[styles.infoValue, { width: '16%' }]}>{row.percent}</Text>
                  <Text style={[styles.infoValue, { width: '28%' }]}>{row.amount}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {conditionRows.length > 0 ? (
          <View style={styles.sectionCompact} wrap={false} minPresenceAhead={lastBlock === 'conditions' ? AGREEMENT_PRESENCE : undefined}>
            <Text style={styles.sectionTitle}>{t.conditions}</Text>
            {conditionRows.map((row, index) => (
              <View key={`condition-${index}`} style={index === conditionRows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}>
                <Text style={styles.infoKey}>{row.label}</Text>
                <Text style={[styles.infoValue, { textAlign: 'left' }]}>{row.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {quote.notes && shortNotes ? (
          <View style={styles.sectionCompact} wrap={false} minPresenceAhead={lastBlock === 'notes' ? AGREEMENT_PRESENCE : undefined}>
            <Text style={styles.sectionTitle}>{t.notes}</Text>
            <View style={styles.notesBox}>
              <Text style={styles.notesText}>{quote.notes}</Text>
            </View>
          </View>
        ) : quote.notes ? (
          <>
            <Text style={styles.sectionTitle} minPresenceAhead={TITLE_PRESENCE}>{t.notes}</Text>
            <View style={styles.notesBox}>
              <Text style={styles.notesText}>{quote.notes}</Text>
            </View>
          </>
        ) : null}

        {/* v3 I17: the company's insurance (décennale, civil liability) and qualifications, when set. */}
        {insurance.lines.length > 0 ? (
          <View style={styles.legalSection} wrap={false} minPresenceAhead={lastBlock === 'insurance' ? AGREEMENT_PRESENCE : undefined} data-testid="pdf-insurance">
            <Text style={styles.legalTitle}>{insurance.title}</Text>
            {insurance.lines.map((line) => (
              <Text key={line} style={styles.legalText}>
                {line}
              </Text>
            ))}
          </View>
        ) : null}

        {/* M02/B4: company document texts (B6), printed only when provided. R-02: legal mentions as small print. */}
        {quote.legalMentions ? (
          <View style={styles.legalSection} wrap={false} minPresenceAhead={lastBlock === 'legal' && quote.legalMentions.length <= SHORT_NOTES ? AGREEMENT_PRESENCE : undefined}>
            <Text style={styles.legalTitle}>{t.legalMentions}</Text>
            <Text style={styles.legalText}>{quote.legalMentions}</Text>
          </View>
        ) : null}

        {/* v3 I27: the company's general terms (CGV), appended when set. */}
        {hasTerms ? (
          <View style={styles.legalSection}>
            <Text style={styles.legalTitle}>{t.terms}</Text>
            <Text style={styles.legalText}>{quote.termsText}</Text>
          </View>
        ) : null}

        {/* A long company footer text stays in the page flow; a short one is repeated in the footer of every page. */}
        {quote.footerText && !shortFooterText ? (
          <View style={styles.legalSection} wrap={false}>
            <Text style={styles.legalText}>{quote.footerText}</Text>
          </View>
        ) : null}

        <View style={styles.agreementSection} wrap={false}>
          <Text style={styles.agreementTitle}>{t.agreementTitle}</Text>
          <View style={styles.agreementBox}>
            <View style={styles.agreementFields}>
            <View style={styles.agreementInputRow}>
              <Text style={[styles.agreementLabel, styles.agreementLabelClient]}>{t.clientNameLabel}</Text>
              {signedClientName ? (
                <Text style={styles.agreementInlineValue}>{signedClientName}</Text>
              ) : (
                <View style={styles.agreementInlineLine} />
              )}
            </View>

            <View style={styles.agreementInputRow}>
              <Text style={styles.agreementLabel}>{t.dateLabel}</Text>
              {signedDate ? (
                <Text style={styles.agreementInlineValue}>{signedDate}</Text>
              ) : (
                <View style={styles.agreementInlineLine} />
              )}
            </View>

            {isSigned ? (
              <Text style={styles.approvalText}>
                {[quote.approvalText || t.approvalDefault, quote.signerRole ? `${t.signedBy} ${signedClientName} (${quote.signerRole})` : null].filter(Boolean).join(' \u00b7 ')}
              </Text>
            ) : null}
            </View>

            <View style={styles.signatureBox}>
              {signatureDataUrl ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <Image style={styles.signatureImage} src={signatureDataUrl} />
              ) : (
                <Text style={styles.signatureBoxHint}>{t.signatureLabel}</Text>
              )}
            </View>
          </View>
          {hasTerms ? (
            <View style={styles.tncRow}>
              <Text style={styles.tncText}>{t.tncText1}</Text>
              <Text style={styles.tncLink}>{t.tncLink}</Text>
              <Text style={styles.tncText}>{t.tncText2}</Text>
            </View>
          ) : null}
        </View>

        <PdfPageFooter
          identifiers={[
            [t.vat, company?.vatNumber],
            [t.matricule, company?.matriculeNumber],
            [t.rcs, company?.rcsNumber],
            [t.businessAuthorization, company?.businessAuthorizationNumber],
          ]}
          // Client report 16 Dec 2026: the validity is printed once, in the conditions (no repeat in the footer).
          notes={[shortFooterText]}
          documentNumber={quote.quoteNumber}
          pageLabel={t.page}
          locale={locale}
          inset={PAGE_INSET}
        />
      </Page>
    </Document>
  );
}
