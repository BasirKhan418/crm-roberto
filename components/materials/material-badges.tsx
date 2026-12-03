'use client';

import { AlertTriangleIcon } from 'lucide-react';

import type { MaterialRequirementStatus } from '@/lib/materials/constants';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const PILL = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold';

/** M06/F1: "Low stock" pill (red, with text and an icon: colour is never the only signal). */
export function LowStockBadge({ locale, testId }: { locale: TranslationLocale; testId?: string }) {
  return (
    <span className={cn(PILL, 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100')} data-testid={testId}>
      <AlertTriangleIcon className="size-3" aria-hidden />
      {translate(locale, 'materials.ui.lowStock')}
    </span>
  );
}

const REQUIREMENT_STYLES: Record<MaterialRequirementStatus, string> = {
  open: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  partially_reserved: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  reserved: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  ordered: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/60 dark:text-indigo-100',
  partially_received: 'bg-violet-100 text-violet-900 dark:bg-violet-900/60 dark:text-violet-100',
  available: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  consumed: 'bg-teal-100 text-teal-900 dark:bg-teal-900/60 dark:text-teal-100',
  cancelled: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100',
};

/** M06/F1: requirement status pill (colour + text, M06-D8 statuses). */
export function RequirementStatusBadge({ locale, status, testId }: { locale: TranslationLocale; status: MaterialRequirementStatus; testId?: string }) {
  return (
    <span className={cn(PILL, REQUIREMENT_STYLES[status])} data-testid={testId} data-status={status}>
      {translate(locale, `materials.ui.status.${status}`)}
    </span>
  );
}
