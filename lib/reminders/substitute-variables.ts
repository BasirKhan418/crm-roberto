import { remainingDueOf, type PayableInvoiceFields } from '@/lib/construction/retention';

import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { getInvoiceDaysOverdue } from '@/lib/invoices/overdue';
import { buildInvoicePayUrl, isTokenExpired } from '@/lib/tokens';

export interface ReminderVariables {
  clientName: string;
  companyName: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  daysOverdue: number;
  amountDue: string;
  amountOriginal: string;
  lateFees: string;
  paymentLink: string;
  legalDeadline: string;
  /** Client report 18 Dec 2026 (I14): amount due + late fees ({{amountDue}} itself stays the invoice's remaining amount). */
  totalDue?: string;
  __amountDueCents?: number;
}

type Locale = 'en' | 'fr';

const PAYMENT_LINK_VARIABLE_REGEX = /\{\{\s*paymentLink\s*\}\}|\{\s*paymentLink\s*\}/i;
const PAYMENT_LINK_LINE_REGEX = /^.*(?:\{\{\s*paymentLink\s*\}\}|\{\s*paymentLink\s*\}).*$/gim;

type InvoiceLike = PayableInvoiceFields & {
  invoiceNumber?: string | null;
  date?: Date | string | null;
  dueDate?: Date | string | null;
  totalIncludingTax?: number | null;
  clientSnapshot?: {
    fullName?: string | null;
  } | null;
  paymentToken?: string | null;
  paymentTokenExpiry?: Date | string | null;
  amountPaid?: number | null;
  paidAmount?: number | null;
  paymentsTotal?: number | null;
  payments?: Array<{ amount?: number | null }> | null;
};

type CompanyProfileLike = {
  companyName?: string | null;
  ownerName?: string | null;
};

const DEFAULT_APP_URL = '';

function asDate(value: unknown): Date | null {
  if (!value) {
    return null;
  }

  const parsed = new Date(value as string | number | Date);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatDateByLocale(value: Date | null, locale: Locale): string {
  if (!value) {
    return '';
  }

  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(value);
}

function formatCurrencyEur(cents: number, locale: Locale): string {
  const normalized = Number.isFinite(cents) ? cents : 0;
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    style: 'currency',
    currency: 'EUR',
  }).format(normalized / 100);
}

function resolvePaidAmount(invoice: InvoiceLike): number {
  if (typeof invoice.amountPaid === 'number') {
    return Math.max(0, Math.round(invoice.amountPaid));
  }

  if (typeof invoice.paidAmount === 'number') {
    return Math.max(0, Math.round(invoice.paidAmount));
  }

  if (typeof invoice.paymentsTotal === 'number') {
    return Math.max(0, Math.round(invoice.paymentsTotal));
  }

  if (Array.isArray(invoice.payments)) {
    return invoice.payments.reduce((sum, item) => sum + Math.max(0, Math.round(item?.amount ?? 0)), 0);
  }

  return 0;
}

function stripPaymentLinkLines(template: string): string {
  return template
    .replace(PAYMENT_LINK_LINE_REGEX, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Client report 17 Dec 2026 (I14): a line whose late-fee variable is empty ("Pénalités de retard :") is removed.
const LATE_FEES_LINE_REGEX = /^.*(?:\{\{\s*lateFees\s*\}\}|\{\s*lateFees\s*\}).*(?:\r?\n|$)/gim;

const DAYS_OVERDUE_VAR = String.raw`(?:\{\{\s*daysOverdue\s*\}\}|\{\s*daysOverdue\s*\})`;
// Client report 18 Dec 2026 (I14 / R30): "en retard de 0 jour(s)" must never be sent for an invoice that is not late.
// The sentences below are the ones of the default templates (and close variants); companies keep them in their stored
// templates, so they are rewritten when the text is rendered, not in the defaults only.
const NOT_OVERDUE_REWRITES: Array<{ pattern: RegExp; withDueDate: string; withoutDueDate: string }> = [
  {
    pattern: new RegExp(String.raw`,?\s*(?:qui\s+(?:est|accuse|pr[ée]sente)\s+)?(?:en|un)\s+retard\s+de\s*${DAYS_OVERDUE_VAR}\s*jours?(?:\(s\))?`, 'gi'),
    withDueDate: ", dont l'échéance est fixée au {{dueDate}}",
    withoutDueDate: '',
  },
  {
    pattern: new RegExp(String.raw`,?\s*(?:which\s+is\s+)?(?:now\s+)?${DAYS_OVERDUE_VAR}\s*days?(?:\(s\))?\s*(?:overdue|late|past\s+due)`, 'gi'),
    withDueDate: ', which is due on {{dueDate}}',
    withoutDueDate: '',
  },
  { pattern: /\boverdue\s+invoice\b/gi, withDueDate: 'invoice', withoutDueDate: 'invoice' },
];
const DAYS_FR_REGEX = new RegExp(String.raw`${DAYS_OVERDUE_VAR}(\s*)jour\(s\)`, 'gi');
const DAYS_EN_REGEX = new RegExp(String.raw`${DAYS_OVERDUE_VAR}(\s*)day\(s\)`, 'gi');

/** Wording of the lateness: none when the invoice is not late; "1 jour" / "12 jours" instead of "jour(s)" otherwise. */
export function applyOverdueWording(template: string, vars: Pick<ReminderVariables, 'daysOverdue' | 'dueDate'>): string {
  const days = Math.max(0, Math.round(Number(vars.daysOverdue) || 0));
  if (days <= 0) {
    const hasDueDate = Boolean(String(vars.dueDate ?? '').trim());
    return NOT_OVERDUE_REWRITES.reduce(
      (current, rule) => current.replace(rule.pattern, hasDueDate ? rule.withDueDate : rule.withoutDueDate),
      template
    );
  }
  return template
    .replace(DAYS_FR_REGEX, (_full, gap: string) => `${days}${gap || ' '}${days === 1 ? 'jour' : 'jours'}`)
    .replace(DAYS_EN_REGEX, (_full, gap: string) => `${days}${gap || ' '}${days === 1 ? 'day' : 'days'}`);
}

export function substituteVariables(template: string, vars: ReminderVariables): string {
  let source = !vars.paymentLink && templateIncludesPaymentLinkVariable(template)
    ? stripPaymentLinkLines(template)
    : template;
  if (!String(vars.lateFees ?? '').trim()) {
    source = source.replace(LATE_FEES_LINE_REGEX, '');
  }
  source = applyOverdueWording(source, vars);

  return source
    .replace(/\{\{\s*([a-zA-Z][\w]*)\s*\}\}|\{\s*([a-zA-Z][\w]*)\s*\}/g, (_full, keyA: string, keyB: string) => {
      const key = keyA || keyB;
      const value = vars[key as keyof ReminderVariables];
      return value === undefined || value === null ? '' : String(value);
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function templateIncludesPaymentLinkVariable(template: string): boolean {
  return PAYMENT_LINK_VARIABLE_REGEX.test(template);
}

export function ensureReminderBodyHasPaymentLink({
  renderedBody,
  paymentLink,
  locale,
}: {
  renderedBody: string;
  paymentLink: string;
  locale: Locale;
}): string {
  if (!paymentLink) {
    return renderedBody;
  }

  if (renderedBody.includes(paymentLink)) {
    return renderedBody;
  }

  const suffix = locale === 'fr' ? `Lien de paiement : ${paymentLink}` : `Payment link: ${paymentLink}`;
  const trimmed = renderedBody.trim();

  return trimmed ? `${trimmed}\n\n${suffix}` : suffix;
}

export function buildReminderVars(
  invoice: InvoiceLike,
  _settings: unknown,
  companyProfile: CompanyProfileLike | null,
  locale: Locale,
  options?: { paidCents?: number | null; companyName?: string | null; now?: Date }
): ReminderVariables {
  const dueDate = asDate(invoice.dueDate);
  const invoiceDate = asDate(invoice.date);
  const invoiceTotal = Math.max(0, Math.round(invoice.totalIncludingTax ?? 0));
  // Client report 17 Dec 2026 (I14): the amount due of the e-mail is the invoice's "reste à payer" (TTC − credit
  // notes − retention withheld − payments received), the same figure as the invoice page and the attached PDF.
  const paidAmount = typeof options?.paidCents === 'number' ? Math.max(0, Math.round(options.paidCents)) : resolvePaidAmount(invoice);
  const amountDueCents = remainingDueOf(invoice, paidAmount);

  // Client report 18 Dec 2026 (I14): calendar days, the same count as the reminder dialog and the invoice list
  // (an invoice is late from the day after its due date).
  const daysOverdue = dueDate ? getInvoiceDaysOverdue(dueDate, options?.now ?? new Date()) : 0;

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || DEFAULT_APP_URL;
  const hasValidToken =
    typeof invoice.paymentToken === 'string' &&
    invoice.paymentToken.trim().length > 0 &&
    !isTokenExpired(asDate(invoice.paymentTokenExpiry));

  const paymentLink = hasValidToken && appUrl ? buildInvoicePayUrl(invoice.paymentToken!.trim(), appUrl) : '';

  return {
    clientName: invoice.clientSnapshot?.fullName?.trim() || 'Client',
    companyName: options?.companyName?.trim() || companyProfile?.companyName?.trim() || companyProfile?.ownerName?.trim() || '',
    invoiceNumber: invoice.invoiceNumber?.trim() ? formatInvoiceDisplayNumber(locale, invoice.invoiceNumber.trim()) : '',
    invoiceDate: formatDateByLocale(invoiceDate, locale),
    dueDate: formatDateByLocale(dueDate, locale),
    daysOverdue,
    amountDue: formatCurrencyEur(amountDueCents, locale),
    amountOriginal: formatCurrencyEur(invoiceTotal, locale),
    lateFees: '',
    paymentLink,
    legalDeadline: '',
    totalDue: formatCurrencyEur(amountDueCents, locale),
    __amountDueCents: amountDueCents,
  };
}
