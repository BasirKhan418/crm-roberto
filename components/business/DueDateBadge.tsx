'use client';

import { AlertTriangleIcon, CalendarClockIcon, CalendarIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import { dayBounds, dayStartOffset } from '@/lib/tasks/dates';
import { cn } from '@/lib/utils';

export type DueState = 'overdue' | 'today' | 'soon' | 'later' | 'done';

/** Europe/Luxembourg days (M03-D17): overdue before today, "soon" = due within the next 2 days. */
export function dueState(dueDate: string | Date | null | undefined, done = false, now = new Date()): DueState | null {
  if (!dueDate) return null;
  if (done) return 'done';
  const at = new Date(dueDate).getTime();
  const { start, end } = dayBounds(now);
  if (at < start.getTime()) return 'overdue';
  if (at < end.getTime()) return 'today';
  if (at < dayStartOffset(now, 3).getTime()) return 'soon';
  return 'later';
}

const TONES: Record<DueState, string> = {
  overdue: 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200',
  today: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  soon: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  later: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
  done: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
};

/** M03/F1: due date with a text label always present ("Overdue · 28 Nov"); red when overdue, amber within 2 days. */
export function DueDateBadge({ dueDate, done = false, className }: { dueDate: string | Date | null | undefined; done?: boolean; className?: string }) {
  const { locale } = useLocale();
  const state = dueState(dueDate, done);
  if (!state || !dueDate) return null;
  const date = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Luxembourg' }).format(new Date(dueDate));
  const label = translate(locale, `tasks.due.${state}`, { date });
  const Icon = state === 'overdue' ? AlertTriangleIcon : state === 'today' || state === 'soon' ? CalendarClockIcon : CalendarIcon;
  return (
    <span data-due-state={state} className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium', TONES[state], className)}>
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </span>
  );
}
