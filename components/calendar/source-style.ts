/**
 * M03/F4: colour + icon per calendar source (the text label is always shown too, never colour alone).
 * Tailwind needs literal class names, hence the explicit map keyed by SOURCE_COLOR tokens.
 */
import { BriefcaseIcon, CakeIcon, CalendarClockIcon, CheckSquareIcon, FileTextIcon, FolderKanbanIcon, PhoneCallIcon, PlaneIcon, ReceiptIcon, UsersIcon, type LucideIcon } from 'lucide-react';

import type { CalendarSource } from '@/lib/calendar/feed-rules';

/** Filter chips: project_start + project_end share one "Projects" chip. */
export const SOURCE_FILTERS = ['event', 'quote_expiry', 'invoice_due', 'task_due', 'supplier_payment_due', 'follow_up', 'project', 'internal_event', 'absence', 'birthday'] as const;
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
  internal_event: UsersIcon,
  absence: PlaneIcon,
  birthday: CakeIcon,
};

const COLOR_CLASSES: Record<string, { chip: string; dot: string; accent: string }> = {
  blue: { chip: 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100', dot: 'bg-blue-600', accent: 'border-l-blue-600' },
  violet: { chip: 'border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-100', dot: 'bg-violet-600', accent: 'border-l-violet-600' },
  amber: { chip: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100', dot: 'bg-amber-600', accent: 'border-l-amber-600' },
  emerald: { chip: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100', dot: 'bg-emerald-600', accent: 'border-l-emerald-600' },
  rose: { chip: 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100', dot: 'bg-rose-600', accent: 'border-l-rose-600' },
  cyan: { chip: 'border-cyan-200 bg-cyan-50 text-cyan-900 dark:border-cyan-900 dark:bg-cyan-950 dark:text-cyan-100', dot: 'bg-cyan-700', accent: 'border-l-cyan-700' },
  indigo: { chip: 'border-indigo-200 bg-indigo-50 text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-100', dot: 'bg-indigo-600', accent: 'border-l-indigo-600' },
  orange: { chip: 'border-orange-200 bg-orange-50 text-orange-900 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-100', dot: 'bg-orange-600', accent: 'border-l-orange-600' },
  pink: { chip: 'border-pink-200 bg-pink-50 text-pink-900 dark:border-pink-900 dark:bg-pink-950 dark:text-pink-100', dot: 'bg-pink-600', accent: 'border-l-pink-600' },
  teal: { chip: 'border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-900 dark:bg-teal-950 dark:text-teal-100', dot: 'bg-teal-700', accent: 'border-l-teal-700' },
  sky: { chip: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100', dot: 'bg-sky-700', accent: 'border-l-sky-700' },
  stone: { chip: 'border-stone-200 bg-stone-50 text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100', dot: 'bg-stone-600', accent: 'border-l-stone-600' },
  red: { chip: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100', dot: 'bg-red-600', accent: 'border-l-red-600' },
  lime: { chip: 'border-lime-200 bg-lime-50 text-lime-900 dark:border-lime-900 dark:bg-lime-950 dark:text-lime-100', dot: 'bg-lime-700', accent: 'border-l-lime-700' },
  fuchsia: { chip: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-900 dark:border-fuchsia-900 dark:bg-fuchsia-950 dark:text-fuchsia-100', dot: 'bg-fuchsia-600', accent: 'border-l-fuchsia-600' },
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
  internal_event: 'indigo',
  absence: 'orange',
  birthday: 'pink',
};

export function filterColor(filter: SourceFilter) {
  return colorClasses(FILTER_COLOR[filter]);
}

export function sourceLabelKey(filter: SourceFilter | CalendarSource): string {
  return filter === 'project' ? 'projects.entityNamePlural' : `calendar.sources.${filter}`;
}

/** Universal Planning spec §3: the source chips that belong to each agenda mode. */
export const INTERNAL_FILTERS: readonly SourceFilter[] = ['internal_event', 'absence', 'birthday'];
export function filterInMode(filter: SourceFilter, mode: 'general' | 'internal' | 'all'): boolean {
  if (mode === 'all') return true;
  return mode === 'internal' ? INTERNAL_FILTERS.includes(filter) : !INTERNAL_FILTERS.includes(filter);
}

/** Colour names usable by departments, teams and custom categories (all have literal classes above). */
export const PALETTE_COLORS = Object.keys(COLOR_CLASSES);
