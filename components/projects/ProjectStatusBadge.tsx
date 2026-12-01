'use client';

import { useLocale } from '@/components/providers/locale-provider';
import type { ProjectStatus } from '@/hooks/useProjects';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export const PROJECT_STATUS_STYLES: Record<ProjectStatus, string> = {
  draft: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  planned: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  in_progress: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  on_hold: 'bg-violet-100 text-violet-900 dark:bg-violet-900/60 dark:text-violet-100',
  completed: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  cancelled: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
};

export function projectStatusLabel(locale: 'en' | 'fr', status: ProjectStatus): string {
  return translate(locale, `projects.statuses.${status}`);
}

/** M03/F2: project status pill (colour + text, never colour alone). */
export function ProjectStatusBadge({ status, className }: { status: ProjectStatus; className?: string }) {
  const { locale } = useLocale();
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', PROJECT_STATUS_STYLES[status], className)}>
      {projectStatusLabel(locale, status)}
    </span>
  );
}
