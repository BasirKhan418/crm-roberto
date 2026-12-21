'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import { daysUntil, type TenderResponseStatus } from '@/lib/tenders/response';
import { cn } from '@/lib/utils';
import { businessToday } from '@/lib/calendar/view';

const STYLES: Record<TenderResponseStatus, string> = {
  received: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  pricing: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  answered: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  accepted: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  refused: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
  no_follow_up: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200',
};

/** Client spec 21 Dec 2026 §2.1: Reçu / En chiffrage / Répondu / Accepté / Refusé / Sans suite (text + colour). */
export function TenderResponseBadge({ status, className }: { status: TenderResponseStatus; className?: string }) {
  const { locale } = useLocale();
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', STYLES[status], className)} data-testid={`tender-response-${status}`}>
      {translate(locale, `tenderResponse.status.${status}`)}
    </span>
  );
}

/** §2.2: « Remise dans 3 j » / « Remise aujourd'hui » / « Date limite dépassée » while the tender is still open. */
export function TenderDeadlineBadge({ deadline, status, now = new Date() }: { deadline: string | null; status: TenderResponseStatus; now?: Date }) {
  const { locale } = useLocale();
  if (!deadline || (status !== 'received' && status !== 'pricing')) return null;
  const days = daysUntil(businessToday(now), deadline);
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.deadline.${key}`, vars);
  const text = days < 0 ? t('badgePast') : days === 0 ? t('badgeToday') : t('badgeDays', { days });
  const tone = days < 0 ? 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100' : days <= 3 ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200';
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', tone)}>{text}</span>;
}
