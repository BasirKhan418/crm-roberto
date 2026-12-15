'use client';

import { useCallback } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { useTerm } from '@/hooks/useTerm';
import { translate } from '@/lib/i18n/messages';
import { frenchGender } from '@/lib/term-grammar';
import type { TaskStatus } from '@/lib/tasks/constants';
import { cn } from '@/lib/utils';

export const TASK_STATUS_STYLES: Record<TaskStatus, string> = {
  todo: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  in_progress: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  blocked: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
  done: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  cancelled: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100',
};

/**
 * The status in the locale. French past participles agree with the company's word for a task (test report v3:
 * « Ordre de travail » is masculine, so « Bloqué », « Terminé », « Annulé »; « Tâche » keeps « Bloquée »…).
 */
export function taskStatusLabel(locale: 'en' | 'fr', status: TaskStatus, taskWord?: string | null): string {
  const label = translate(locale, `tasks.statuses.${status}`);
  if (locale !== 'fr' || !taskWord || frenchGender(taskWord) !== 'm') return label;
  return label.replace(/ée$/u, 'é');
}

/** taskStatusLabel with the signed-in company's word for a task. */
export function useTaskStatusLabel(): (status: TaskStatus) => string {
  const { locale } = useLocale();
  const { term } = useTerm();
  const taskWord = term('task');
  return useCallback((status: TaskStatus) => taskStatusLabel(locale, status, taskWord), [locale, taskWord]);
}

export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  const label = useTaskStatusLabel();
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', TASK_STATUS_STYLES[status], className)}>{label(status)}</span>;
}
