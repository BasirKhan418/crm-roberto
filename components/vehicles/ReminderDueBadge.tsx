'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { reminderDueState } from '@/lib/vehicles/format';

/** Due date of a maintenance reminder: red when overdue, amber within 30 days, neutral later. */
export function ReminderDueBadge({ dueDate, closed = false }: { dueDate: string; closed?: boolean }) {
  const { locale } = useLocale();
  const state = closed ? 'later' : reminderDueState(dueDate);
  const overdue = state === 'overdue';
  const soon = state === 'soon';
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums',
        overdue && 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300',
        soon && 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300',
        !overdue && !soon && 'border-border bg-secondary/50 text-muted-foreground',
      )}
    >
      {overdue ? `${translate(locale, 'vehicles.reminders.overdue')} · ` : ''}
      {formatDay(locale, dueDate)}
    </span>
  );
}
