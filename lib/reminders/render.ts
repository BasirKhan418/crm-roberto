/**
 * Client report 18 Dec 2026 (I14): the ONE place where a payment reminder is rendered. The preview of the reminder
 * dialog (POST /api/invoices/[id]/reminders/preview), the manual send (…/reminders/send), the dashboard quick action
 * and the automatic pass (lib/cron/reminder-pass.ts) all call `renderReminder`, so the e-mail a client receives is,
 * by construction, the text the user saw before sending. Pure: no database, no clock other than `now`.
 */
import dayjs from 'dayjs';

import { remainingDueOf } from '@/lib/construction/retention';
import { translate } from '@/lib/i18n/messages';
import { getInvoiceDueDayOffset } from '@/lib/invoices/overdue';
import {
  buildFallbackReminderSubject,
  computeLateFeeAmountCents,
  getReminderLevelKey,
  mergeLateFeeIntoVariables,
  type LateFeeConfig,
  type ReminderLevel,
  type ReminderLevelKey,
} from '@/lib/reminders/core';
import { buildReminderVars, ensureReminderBodyHasPaymentLink, substituteVariables, type ReminderVariables } from '@/lib/reminders/substitute-variables';

type Locale = 'en' | 'fr';
type TemplatesByLocale = Partial<Record<Locale, Partial<Record<ReminderLevelKey, { subject?: string | null; body?: string | null }>>>>;

export interface RenderReminderInput {
  invoice: Parameters<typeof buildReminderVars>[0] & { invoiceNumber?: string | null };
  level: ReminderLevel;
  locale: Locale;
  /** Already normalised (normalizeReminderTemplates). */
  templates?: TemplatesByLocale | null;
  lateFee?: LateFeeConfig | null;
  legalNoticeDelayDays?: number | null;
  companyProfile?: Parameters<typeof buildReminderVars>[2];
  /** Resolved display name of the company (resolveCompanyDisplayName). */
  companyName: string;
  /** Sum of the succeeded payments of the invoice, cents. */
  paidCents: number;
  /** Public payment page of the invoice ('' when the app URL is not configured). */
  paymentLink: string;
  subjectOverride?: string | null;
  bodyOverride?: string | null;
  now?: Date;
}

export interface RenderedReminder {
  level: ReminderLevel;
  levelKey: ReminderLevelKey;
  locale: Locale;
  subject: string;
  body: string;
  /** Title shown at the top of the e-mail ("Rappel – Facture FAC-…"). */
  heading: string;
  vars: ReminderVariables;
  remainingAmountCents: number;
  totalIncludingTaxCents: number;
  lateFeeAmountCents: number;
  totalWithLateFeeCents: number;
  daysOverdue: number;
  /** Late = the due date is strictly before today. */
  overdue: boolean;
  /** Days until the due date when not late (0 when due today or unknown). */
  daysUntilDue: number;
  legalDeadline: Date | null;
  legalNoticeDelayDays: 8 | 15;
  paymentLink: string;
}

export function renderReminder(input: RenderReminderInput): RenderedReminder {
  const now = input.now ?? new Date();
  const locale = input.locale;
  const level = input.level;
  const levelKey = getReminderLevelKey(level);
  const paidCents = Math.max(0, Math.round(input.paidCents || 0));

  const remainingAmountCents = remainingDueOf(input.invoice, paidCents);
  const lateFeeAmountCents = computeLateFeeAmountCents(remainingAmountCents, level, input.lateFee ?? undefined);
  const legalNoticeDelayDays: 8 | 15 = input.legalNoticeDelayDays === 15 ? 15 : 8;
  const legalDeadline = level === 4 ? dayjs(now).add(legalNoticeDelayDays, 'day').toDate() : null;

  const baseVars = buildReminderVars(input.invoice, null, input.companyProfile ?? null, locale, {
    paidCents,
    companyName: input.companyName,
    now,
  });
  const vars: ReminderVariables = {
    ...mergeLateFeeIntoVariables({ ...baseVars, paymentLink: input.paymentLink || '' }, lateFeeAmountCents, locale),
    legalDeadline: legalDeadline ? dayjs(legalDeadline).format('DD/MM/YYYY') : '',
  };

  const stored = input.templates?.[locale]?.[levelKey] ?? input.templates?.fr?.[levelKey] ?? input.templates?.en?.[levelKey];
  const invoiceNumber = String(input.invoice.invoiceNumber ?? '');
  const subjectTemplate = input.subjectOverride?.trim() || stored?.subject?.trim() || buildFallbackReminderSubject(level, invoiceNumber, locale);
  const bodyTemplate = input.bodyOverride?.trim() || stored?.body?.trim() || '';

  const subject = substituteVariables(subjectTemplate, vars);
  const body = ensureReminderBodyHasPaymentLink({
    renderedBody: substituteVariables(bodyTemplate, vars),
    paymentLink: vars.paymentLink,
    locale,
  });

  const offset = getInvoiceDueDayOffset(input.invoice.dueDate ?? null, now);
  const heading = `${translate(locale, level === 4 ? 'email.reminder.formalNoticeLabel' : 'email.reminder.documentLabel')} ${vars.invoiceNumber}`.trim();

  return {
    level,
    levelKey,
    locale,
    subject,
    body,
    heading,
    vars,
    remainingAmountCents,
    totalIncludingTaxCents: Math.max(0, Math.round(Number(input.invoice.totalIncludingTax) || 0)),
    lateFeeAmountCents,
    totalWithLateFeeCents: remainingAmountCents + lateFeeAmountCents,
    daysOverdue: vars.daysOverdue,
    overdue: offset !== null && offset > 0,
    daysUntilDue: offset !== null && offset < 0 ? Math.abs(offset) : 0,
    legalDeadline,
    legalNoticeDelayDays,
    paymentLink: vars.paymentLink,
  };
}
