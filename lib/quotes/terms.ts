/**
 * Test report v3 (I14, I22, I23, C6): the terms of the work edited on a quote (site address, planned dates, bill-to,
 * payment schedule, retention). Pure and client-safe: form state (strings) ↔ API payload, and the same checks as
 * validators/quote.schema.ts refineQuoteTerms, with the same message keys.
 */
import { parseLocaleDecimal } from '@/lib/i18n/number-format';

export type QuoteTermsSource = {
  siteAddress?: string | null;
  plannedStartDate?: string | Date | null;
  plannedEndDate?: string | Date | null;
  paymentSchedule?: Array<{ label?: string | null; percent: number }> | null;
  retentionPercent?: number | null;
  retentionMonths?: number | null;
  billToClientId?: string | null;
  /** Client report 17 Dec 2026 B3/B4: overall discount (%). */
  globalDiscountPercent?: number | null;
};

export type QuoteTermsState = {
  siteAddress: string;
  plannedStartDate: string;
  plannedEndDate: string;
  billToClientId: string;
  paymentSchedule: Array<{ label: string; percent: string }>;
  retentionPercent: string;
  retentionMonths: string;
  globalDiscountPercent: string;
};

export type QuoteTermsPayload = {
  siteAddress: string | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  billToClientId: string | null;
  paymentSchedule: Array<{ label: string; percent: number }>;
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
    plannedStartDate: isoDay(source?.plannedStartDate),
    plannedEndDate: isoDay(source?.plannedEndDate),
    billToClientId: source?.billToClientId ?? '',
    paymentSchedule: (source?.paymentSchedule ?? []).map((step) => ({ label: step.label ?? '', percent: percentText(step.percent) })),
    retentionPercent: source?.retentionPercent ? percentText(source.retentionPercent) : '0',
    retentionMonths: String(source?.retentionMonths ?? 12),
    globalDiscountPercent: source?.globalDiscountPercent ? percentText(source.globalDiscountPercent) : '0',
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
  if (!Number.isFinite(retention) || retention < 0 || retention > 10) errors.retentionPercent = 'quoteTerms.validation.retentionRange';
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
    plannedStartDate: state.plannedStartDate || null,
    plannedEndDate: state.plannedEndDate || null,
    billToClientId: state.billToClientId || null,
    paymentSchedule: state.paymentSchedule
      .filter((step) => step.label.trim() || step.percent.trim())
      .map((step) => ({ label: step.label.trim().slice(0, 80), percent: number(step.percent) })),
    retentionPercent: Number.isFinite(retention) ? retention : 0,
    retentionMonths: Number.isFinite(months) ? Math.min(120, Math.max(0, months)) : 12,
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
