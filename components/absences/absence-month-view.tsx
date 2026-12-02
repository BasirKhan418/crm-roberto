'use client';

import { useState } from 'react';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';

import { formatPlanningDay, PersonInitials } from '@/components/planning/planning-shared';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { useAbsences } from '@/hooks/useAbsences';
import { addDays, startOfWeekDay, weekdayIndex } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import { endOfMonthDay, shiftPlanningAnchor } from '@/lib/planning/view';
import { cn } from '@/lib/utils';

const CHIPS = 2;

/**
 * M05/F2: month mini-calendar of the team's APPROVED absences (GET /api/absences?scope=team&status=approved, the
 * month's range, 100 max). Each day lists who is away (initials + "+N"); the full names are in the day's label.
 */
export function AbsenceMonthView({ today }: { today: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `absences.ui.${key}`, vars);
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const from = month;
  const to = endOfMonthDay(month);
  const { absences, error, mutate } = useAbsences({ scope: 'team', status: 'approved', from, to, limit: 100 });

  const gridStart = startOfWeekDay(from);
  const cells = Math.ceil((weekdayIndex(from) + Number(to.slice(8, 10))) / 7) * 7;
  const days = Array.from({ length: cells }, (_, index) => addDays(gridStart, index));
  const weekdays = days.slice(0, 7);

  return (
    <section className="space-y-2 rounded-2xl border bg-card p-3" aria-labelledby="absence-month-title" data-testid="absence-month-view">
      <div className="flex items-center justify-between gap-2">
        <h3 id="absence-month-title" className="text-sm font-semibold">
          {t('monthTitle', { month: formatPlanningDay(locale, from, { month: 'long', year: 'numeric' }) })}
        </h3>
        <div className="flex gap-1">
          <Button type="button" variant="outline" size="icon" className="size-11 sm:size-8" aria-label={t('previousMonth')} onClick={() => setMonth(shiftPlanningAnchor('month', month, -1))} data-testid="absence-month-prev">
            <ChevronLeftIcon className="size-4" aria-hidden />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-11 sm:size-8" aria-label={t('nextMonth')} onClick={() => setMonth(shiftPlanningAnchor('month', month, 1))} data-testid="absence-month-next">
            <ChevronRightIcon className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted-foreground" aria-hidden>
            {weekdays.map((day) => (
              <span key={day}>{formatPlanningDay(locale, day, { weekday: 'short' })}</span>
            ))}
          </div>
          <ol className="grid grid-cols-7 gap-1">
            {days.map((day) => {
              const inMonth = day >= from && day <= to;
              const away = inMonth ? absences.filter((absence) => absence.startDate <= day && absence.endDate >= day) : [];
              const names = away.map((absence) => absence.user?.name ?? '').filter(Boolean);
              const label = names.length > 0 ? t('dayAway', { date: formatPlanningDay(locale, day, { weekday: 'long', day: 'numeric', month: 'long' }), names: names.join(', ') }) : formatPlanningDay(locale, day, { weekday: 'long', day: 'numeric', month: 'long' });
              return (
                <li
                  key={day}
                  className={cn('relative min-h-12 rounded-md border p-1 text-[11px]', !inMonth && 'border-transparent text-muted-foreground', day === today && 'border-sky-700')}
                  data-testid={inMonth ? `absence-month-day-${day}` : undefined}
                >
                  <span className="sr-only">{label}</span>
                  <span aria-hidden className="block tabular-nums">
                    {Number(day.slice(8, 10))}
                  </span>
                  {names.length > 0 ? (
                    <span aria-hidden className="mt-0.5 flex flex-wrap items-center gap-0.5">
                      {names.slice(0, CHIPS).map((name, index) => (
                        <PersonInitials key={`${name}-${index}`} name={name} className="size-5 text-[9px]" />
                      ))}
                      {names.length > CHIPS ? <span className="text-[10px] font-semibold">+{names.length - CHIPS}</span> : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
