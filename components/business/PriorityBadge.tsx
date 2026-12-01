'use client';

import { ArrowDownIcon, ArrowUpIcon, FlameIcon, MinusIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import type { TaskPriority } from '@/lib/tasks/constants';
import { cn } from '@/lib/utils';

const TONES: Record<TaskPriority, string> = {
  low: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
  normal: 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-200',
  high: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  urgent: 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200',
};

const ICONS: Record<TaskPriority, typeof MinusIcon> = { low: ArrowDownIcon, normal: MinusIcon, high: ArrowUpIcon, urgent: FlameIcon };

/** M03/F1: task priority with icon + text (colour is never the only signal). */
export function PriorityBadge({ priority, className }: { priority: TaskPriority; className?: string }) {
  const { locale } = useLocale();
  const Icon = ICONS[priority] ?? MinusIcon;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium', TONES[priority], className)}>
      <Icon className="size-3" aria-hidden="true" />
      {translate(locale, `tasks.priorities.${priority}`)}
    </span>
  );
}
