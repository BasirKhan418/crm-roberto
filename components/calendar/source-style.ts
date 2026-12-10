/**
 * M03/F4: colour + icon per calendar source (the text label is always shown too, never colour alone).
 * Tailwind needs literal class names, hence the explicit map keyed by SOURCE_COLOR tokens.
 */
import { BriefcaseIcon, CalendarClockIcon, CheckSquareIcon, FileTextIcon, FolderKanbanIcon, PhoneCallIcon, ReceiptIcon, type LucideIcon } from 'lucide-react';

import type { CalendarSource } from '@/lib/calendar/feed-rules';

/** Filter chips: project_start + project_end share one "Projects" chip. */
export const SOURCE_FILTERS = ['event', 'quote_expiry', 'invoice_due', 'task_due', 'supplier_payment_due', 'follow_up', 'project'] as const;
export type SourceFilter = (typeof SOURCE_FILTERS)[number];

export function filterOfSource(source: string): SourceFilter {
  return source === 'project_start' || source === 'project_end' ? 'project' : (source as SourceFilter);
}

export const SOURCE_ICON: Record<SourceFilter, LucideIcon> = {
  event: CalendarClockIcon,
  quote_expiry: FileTextIcon,
  invoice_due: ReceiptIcon,
  task_due: CheckSquareIcon,
  supplier_payment_due: BriefcaseIcon,
  follow_up: PhoneCallIcon,
  project: FolderKanbanIcon,
};

const COLOR_CLASSES: Record<string, { chip: string; dot: string; accent: string }> = {
  blue: { chip: 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100', dot: 'bg-blue-600', accent: 'border-l-blue-600' },
  violet: { chip: 'border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-100', dot: 'bg-violet-600', accent: 'border-l-violet-600' },
  amber: { chip: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100', dot: 'bg-amber-600', accent: 'border-l-amber-600' },
  emerald: { chip: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100', dot: 'bg-emerald-600', accent: 'border-l-emerald-600' },
  rose: { chip: 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100', dot: 'bg-rose-600', accent: 'border-l-rose-600' },
  cyan: { chip: 'border-cyan-200 bg-cyan-50 text-cyan-900 dark:border-cyan-900 dark:bg-cyan-950 dark:text-cyan-100', dot: 'bg-cyan-700', accent: 'border-l-cyan-700' },
  slate: { chip: 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100', dot: 'bg-slate-600', accent: 'border-l-slate-600' },
};

export function colorClasses(color: string | null | undefined) {
  return COLOR_CLASSES[color ?? ''] ?? COLOR_CLASSES.slate;
}

const FILTER_COLOR: Record<SourceFilter, string> = {
  event: 'blue',
  quote_expiry: 'violet',
  invoice_due: 'amber',
  task_due: 'emerald',
  supplier_payment_due: 'rose',
  follow_up: 'cyan',
  project: 'slate',
};

export function filterColor(filter: SourceFilter) {
  return colorClasses(FILTER_COLOR[filter]);
}

export function sourceLabelKey(filter: SourceFilter | CalendarSource): string {
  return filter === 'project' ? 'projects.entityNamePlural' : `calendar.sources.${filter}`;
}
