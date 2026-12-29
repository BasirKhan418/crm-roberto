'use client';

import { CheckIcon, PaperclipIcon, XIcon } from 'lucide-react';

import { hrCount } from '@/components/hr/shared';
import { AbsenceIcon, absenceTypeLabel, formatPlanningDay } from '@/components/planning/planning-shared';
import { Button } from '@/components/ui/button';
import type { AbsenceItem } from '@/hooks/useAbsences';
import type { AbsenceStatus } from '@/lib/absences/constants';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const STATUS_STYLES: Record<AbsenceStatus, string> = {
  pending: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  approved: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  rejected: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
  cancelled: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
};

/** M05/F2: absence status pill (colour + text). */
export function AbsenceStatusBadge({ locale, status, testId }: { locale: TranslationLocale; status: AbsenceStatus; testId?: string }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_STYLES[status])} data-testid={testId} data-status={status}>
      {translate(locale, `absences.statuses.${status}`)}
    </span>
  );
}

export function absencePeriod(locale: TranslationLocale, absence: Pick<AbsenceItem, 'startDate' | 'endDate' | 'halfDayStart' | 'halfDayEnd'>): string {
  const t = (key: string) => translate(locale, `absences.ui.${key}`);
  const fmt = (day: string) => formatPlanningDay(locale, day, { day: 'numeric', month: 'short', year: 'numeric' });
  const start = `${fmt(absence.startDate)}${absence.halfDayStart ? ` (${t('halfDay')})` : ''}`;
  if (absence.startDate === absence.endDate) return start;
  return `${start} → ${fmt(absence.endDate)}${absence.halfDayEnd ? ` (${t('halfDay')})` : ''}`;
}

export type AbsenceAction = 'approve' | 'reject' | 'cancel';

/**
 * M05/F2: absence requests as cards (one layout for phone and desktop). Actions are decided by the page:
 * the owner cancels a pending request; a manager approves / rejects a pending one and cancels an approved one.
 */
export function AbsenceList({
  locale,
  items,
  showPerson,
  actionsFor,
  onAction,
}: {
  locale: TranslationLocale;
  items: readonly AbsenceItem[];
  showPerson: boolean;
  actionsFor: (absence: AbsenceItem) => AbsenceAction[];
  onAction: (absence: AbsenceItem, action: AbsenceAction) => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `absences.ui.${key}`, vars);
  return (
    <ul className="space-y-2">
      {items.map((absence) => {
        const actions = actionsFor(absence);
        const typeLabel = absenceTypeLabel(locale, absence.type);
        return (
          <li key={absence._id} className="space-y-2 rounded-2xl border bg-card p-3 shadow-sm" data-testid={`absence-row-${absence._id}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2">
                <AbsenceIcon type={absence.type} className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{showPerson && absence.user ? `${absence.user.name} · ${typeLabel}` : typeLabel}</p>
                  <p className="text-xs text-muted-foreground">
                    {absencePeriod(locale, absence)} · {hrCount(locale, 'absences.days', absence.workingDays)}
                  </p>
                </div>
              </div>
              <AbsenceStatusBadge locale={locale} status={absence.status} testId={`absence-status-${absence._id}`} />
            </div>
            {absence.reason ? <p className="text-sm whitespace-pre-line">{absence.reason}</p> : null}
            {absence.reviewNote ? (
              <p className="text-xs text-muted-foreground">
                {t('reviewNote', { name: absence.reviewedBy?.name ?? '' })} {absence.reviewNote}
              </p>
            ) : absence.reviewedBy && absence.status !== 'pending' ? (
              <p className="text-xs text-muted-foreground">{t('reviewedBy', { name: absence.reviewedBy.name })}</p>
            ) : null}
            {absence.attachment || actions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {absence.attachment ? (
                  <Button asChild variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                    <a href={`/api/absences/${absence._id}/attachment`} target="_blank" rel="noopener noreferrer" data-testid={`absence-attachment-${absence._id}`}>
                      <PaperclipIcon className="size-4" aria-hidden />
                      <span className="max-w-48 truncate">{absence.attachment.fileName}</span>
                    </a>
                  </Button>
                ) : null}
                <div className="ml-auto flex flex-wrap gap-2">
                  {actions.includes('approve') ? (
                    <Button type="button" size="sm" className="min-h-11 sm:min-h-8" onClick={() => onAction(absence, 'approve')} data-testid={`absence-approve-${absence._id}`}>
                      <CheckIcon className="size-4" aria-hidden />
                      {t('approve')}
                    </Button>
                  ) : null}
                  {actions.includes('reject') ? (
                    <Button type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => onAction(absence, 'reject')} data-testid={`absence-reject-${absence._id}`}>
                      <XIcon className="size-4" aria-hidden />
                      {t('reject')}
                    </Button>
                  ) : null}
                  {actions.includes('cancel') ? (
                    <Button type="button" size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => onAction(absence, 'cancel')} data-testid={`absence-cancel-${absence._id}`}>
                      {t('cancelRequest')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
