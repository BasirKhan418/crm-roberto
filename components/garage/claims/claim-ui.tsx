'use client';

import { Badge } from '@/components/ui/badge';
import type { ClaimStatus } from '@/lib/garage/claims';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

/** Garage sector (§9): shared bits of the claim screens. Colour always comes with the status text. */
const STATUS_TONES: Record<ClaimStatus, string> = {
  new: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  documents_pending: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  expert_appointed: 'bg-violet-100 text-violet-900 dark:bg-violet-900/60 dark:text-violet-100',
  expertise_scheduled: 'bg-violet-100 text-violet-900 dark:bg-violet-900/60 dark:text-violet-100',
  quotation_submitted: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  waiting_approval: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  partially_approved: 'bg-teal-100 text-teal-900 dark:bg-teal-900/60 dark:text-teal-100',
  approved: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  refused: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
  repair_in_progress: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  completed: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  invoiced: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/60 dark:text-indigo-100',
  settled: 'bg-emerald-200 text-emerald-950 dark:bg-emerald-800 dark:text-emerald-50',
  closed: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
};

export function ClaimStatusBadge({ status, locale, className }: { status: ClaimStatus; locale: TranslationLocale; className?: string }) {
  return (
    <Badge variant="secondary" className={cn('whitespace-nowrap', STATUS_TONES[status], className)} data-testid="claim-status">
      {translate(locale, `garage.claims.statuses.${status}`)}
    </Badge>
  );
}

export const claimText = (locale: TranslationLocale) => (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.claims.${key}`, vars);

export function formatDay(value: string | null | undefined, locale: TranslationLocale): string {
  if (!value) return '—';
  // Luxembourg days (UTC+1/+2): a day stored at UTC midnight and an instant both read as the business day.
  return new Date(value).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BUSINESS_TIME_ZONE });
}

export function formatDateTime(value: string | null | undefined, locale: TranslationLocale): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE });
}

/** yyyy-mm-dd of an ISO date for <input type="date"> (local day). */
export function dayInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
