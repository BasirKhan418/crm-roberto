/**
 * Test report v3 (I14, I22, I23, C6): the terms of the work edited on a quote (site address, planned dates, bill-to,
 * payment schedule, retention). Pure and client-safe: form state (strings) ↔ API payload, and the same checks as
 * validators/quote.schema.ts refineQuoteTerms, with the same message keys.
 */
import { parseLocaleDecimal } from '@/lib/i18n/number-format';
import { roundToDecimals } from '@/lib/money';

/** Client spec 21 Dec 2026 §4.1: the type of a payment step, kept when the quote becomes a project schedule. */
export const PAYMENT_STEP_TYPES = ['advance', 'progress', 'final'] as const;
export type PaymentStepType = (typeof PAYMENT_STEP_TYPES)[number];
/** §4.1: « nombre d'étapes illimité » (technical cap). */
export const PAYMENT_STEPS_MAX = 500;
export const QUOTE_RETENTION_MAX = 100;
export const QUOTE_RETENTION_ADVISED_MAX = 10;
export const QUOTE_RETENTION_MONTHS_MAX = 600;

/** Client list 23 Dec 2026 §2: same maximum as the validity of a tender's answer. */
export const QUOTE_VALIDITY_MAX_DAYS = 730;

/** Quote expiry = quote date + validityDays (30 when none is stored). */
export function quoteExpiryDate(date: Date | string, validityDays: number | null | undefined): Date {
  const days = typeof validityDays === 'number' && Number.isFinite(validityDays) ? validityDays : 30;
  return new Date(new Date(date).getTime() + days * 86_400_000);
}

/** Amount incl. VAT (cents) of each step of a payment schedule; the last step takes the rounding. */
export function scheduleAmounts(totalInclTax: number, percents: readonly number[]): number[] {
  const sum = percents.reduce((total, percent) => total + percent, 0);
  const amounts = percents.map((percent) => roundToDecimals((totalInclTax * percent) / 100, 0));
  if (amounts.length > 0 && Math.abs(sum - 100) <= 0.01) amounts[amounts.length - 1] += totalInclTax - amounts.reduce((total, amount) => total + amount, 0);
  return amounts;
}

/** The type a step gets when none was chosen (quotes saved before): guessed from its name. */
export function paymentStepTypeOfLabel(label: string | null | undefined): PaymentStepType {
  const text = (label ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(solde|reception|final|finale|achevement|livraison|completion|handover|balance)\b|fin (de|des) (chantier|travaux)/.test(text)) return 'final';
  if (/\b(situation|avancement|intermediaire|progress)\b|mi-chantier|mi chantier|mid-site|midway/.test(text)) return 'progress';
  return 'advance';
}

export type QuoteTermsSource = {
  siteAddress?: string | null;
  /** Client list 23 Dec 2026 §2: references of the tender this quote answers. */
  tenderReference?: string | null;
  tenderLot?: string | null;
  leadTime?: string | null;
  plannedStartDate?: string | Date | null;
  plannedEndDate?: string | Date | null;
  paymentSchedule?: Array<{ label?: string | null; percent: number; type?: PaymentStepType | null }> | null;
  retentionPercent?: number | null;
  retentionMonths?: number | null;
  billToClientId?: string | null;
  /** Client report 17 Dec 2026 B3/B4: overall discount (%). */
  globalDiscountPercent?: number | null;
};

export type QuoteTermsState = {
  siteAddress: string;
  tenderReference: string;
  tenderLot: string;
  leadTime: string;
  plannedStartDate: string;
  plannedEndDate: string;
  billToClientId: string;
  /** `type` absent = guessed from the label (older states). */
  paymentSchedule: Array<{ label: string; percent: string; type?: PaymentStepType }>;
  retentionPercent: string;
  retentionMonths: string;
  globalDiscountPercent: string;
};

export type QuoteTermsPayload = {
  siteAddress: string | null;
  tenderReference: string | null;
  tenderLot: string | null;
  leadTime: string | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  billToClientId: string | null;
  paymentSchedule: Array<{ label: string; percent: number; type: PaymentStepType }>;
  retentionPercent: number;
  retentionMonths: number;
  globalDiscountPercent: number;
};

function isoDay(value: string | Date | null | undefined): string {
  if (!value) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
}

function percentText(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function termsFromQuote(source: QuoteTermsSource | null | undefined): QuoteTermsState {
  return {
    siteAddress: source?.siteAddress ?? '',
    tenderReference: source?.tenderReference ?? '',
    tenderLot: source?.tenderLot ?? '',
    leadTime: source?.leadTime ?? '',
    plannedStartDate: isoDay(source?.plannedStartDate),
    plannedEndDate: isoDay(source?.plannedEndDate),
    billToClientId: source?.billToClientId ?? '',
    paymentSchedule: (source?.paymentSchedule ?? []).map((step) => ({ label: step.label ?? '', percent: percentText(step.percent), type: step.type ?? paymentStepTypeOfLabel(step.label) })),
    retentionPercent: source?.retentionPercent ? percentText(source.retentionPercent) : '',
    retentionMonths: String(source?.retentionMonths ?? 12),
    globalDiscountPercent: source?.globalDiscountPercent ? percentText(source.globalDiscountPercent) : '',
  };
}

function number(text: string): number {
  const value = parseLocaleDecimal(text);
  return value === null || Number.isNaN(value) ? Number.NaN : value;
}

/** Sum of the schedule's percentages (NaN steps count as 0). */
export function scheduleTotal(state: Pick<QuoteTermsState, 'paymentSchedule'>): number {
  const total = state.paymentSchedule.reduce((sum, step) => sum + (Number.isFinite(number(step.percent)) ? number(step.percent) : 0), 0);
  return Math.round(total * 100) / 100;
}

/**
 * Message keys of the terms that cannot be saved (field → key). Empty schedule rows (no label, no percent) are
 * ignored; a schedule must add up to 100 %.
 */
export function termsErrors(state: QuoteTermsState): Record<string, string> {
  const errors: Record<string, string> = {};
  if (state.siteAddress.trim().length > 300) errors.siteAddress = 'quoteTerms.validation.siteAddressMax';
  if (state.plannedStartDate && state.plannedEndDate && state.plannedEndDate < state.plannedStartDate) errors.plannedEndDate = 'quoteTerms.validation.endBeforeStart';
  const steps = state.paymentSchedule.filter((step) => step.label.trim() || step.percent.trim());
  if (steps.some((step) => !Number.isFinite(number(step.percent)) || number(step.percent) <= 0 || number(step.percent) > 100)) {
    errors.paymentSchedule = 'quoteTerms.validation.schedulePercent';
  } else if (steps.length > 0 && Math.abs(scheduleTotal({ paymentSchedule: steps }) - 100) > 0.01) {
    errors.paymentSchedule = 'quoteTerms.validation.scheduleTotal';
  }
  const retention = number(state.retentionPercent || '0');
  // Client spec 21 Dec 2026 §4.1: « % libre » (above 10 % the form warns, it does not block).
  if (!Number.isFinite(retention) || retention < 0 || retention > QUOTE_RETENTION_MAX) errors.retentionPercent = 'quoteTerms.validation.retentionRange';
  const months = number(state.retentionMonths || '0');
  if (!Number.isFinite(months) || months < 0 || months > QUOTE_RETENTION_MONTHS_MAX || !Number.isInteger(months)) errors.retentionMonths = 'quoteTerms.validation.retentionMonthsRange';
  // Client report 17 Dec 2026 B3/B4: overall discount 0–100 %, 2 decimals.
  const discount = number(state.globalDiscountPercent || '0');
  if (!Number.isFinite(discount) || discount < 0 || discount > 100 || Math.abs(discount * 100 - Math.round(discount * 100)) > 1e-6) {
    errors.globalDiscountPercent = 'quoteTerms.validation.globalDiscountRange';
  }
  return errors;
}

/** Client report 17 Dec 2026 B3/B4: the overall discount of the form (0 when empty or invalid). */
export function globalDiscountOf(state: Pick<QuoteTermsState, 'globalDiscountPercent'>): number {
  const value = number(state.globalDiscountPercent || '0');
  return Number.isFinite(value) && value > 0 && value <= 100 ? Math.round(value * 100) / 100 : 0;
}

export function termsPayload(state: QuoteTermsState): QuoteTermsPayload {
  const retention = number(state.retentionPercent || '0');
  const months = Math.round(number(state.retentionMonths || '12'));
  return {
    siteAddress: state.siteAddress.trim() || null,
    tenderReference: state.tenderReference.trim() || null,
    tenderLot: state.tenderLot.trim() || null,
    leadTime: state.leadTime.trim() || null,
    plannedStartDate: state.plannedStartDate || null,
    plannedEndDate: state.plannedEndDate || null,
    billToClientId: state.billToClientId || null,
    paymentSchedule: state.paymentSchedule
      .filter((step) => step.label.trim() || step.percent.trim())
      .map((step) => ({ label: step.label.trim().slice(0, 80), percent: number(step.percent), type: step.type ?? paymentStepTypeOfLabel(step.label) })),
    retentionPercent: Number.isFinite(retention) ? retention : 0,
    retentionMonths: Number.isFinite(months) ? Math.min(QUOTE_RETENTION_MONTHS_MAX, Math.max(0, months)) : 12,
    globalDiscountPercent: globalDiscountOf(state),
  };
}

const POSTAL_PREFIX_COUNTRY: Record<string, string> = { L: 'LU', F: 'FR', B: 'BE', D: 'DE', CH: 'CH', NL: 'NL' };

/**
 * Test report v3 (I13, C6): the quote's one-line site address ("12 rue des Lilas, L-1234 Strassen") split into the
 * chantier's street / postal code / city / country. Anything it cannot place stays in the street.
 */
export function splitSiteAddress(text: string | null | undefined): { street: string; postalCode: string; city: string; country: string } | null {
  const parts = String(text ?? '')
    .split(/[,\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const match = /^(?:([A-Za-z]{1,2})\s*-\s*)?(\d{4,5})\s+(.+)$/.exec(parts[index]);
    if (!match) continue;
    const prefix = (match[1] ?? '').toUpperCase();
    return {
      street: parts.slice(0, index).join(', '),
      postalCode: match[2],
      city: [match[3], ...parts.slice(index + 1)].join(', '),
      country: POSTAL_PREFIX_COUNTRY[prefix] ?? '',
    };
  }
  // Client report 17 Dec 2026 (browser re-test): "12, rue des Exemples L-9999 Exempleville" (no comma before the
  // postcode) → street "12, rue des Exemples", postcode 9999, city Exempleville, Luxembourg.
  const last = parts[parts.length - 1];
  const inline = /^(.*[A-Za-zÀ-ÿ].*?)\s+(?:([A-Za-z]{1,2})\s*-\s*)?(\d{4,5})\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' .-]*)$/.exec(last);
  if (inline) {
    const prefix = (inline[2] ?? '').toUpperCase();
    return {
      street: [...parts.slice(0, -1), inline[1].trim()].join(', '),
      postalCode: inline[3],
      city: inline[4].trim(),
      country: POSTAL_PREFIX_COUNTRY[prefix] ?? '',
    };
  }
  return { street: parts.join(', '), postalCode: '', city: '', country: '' };
}
