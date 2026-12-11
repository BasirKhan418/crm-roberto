'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { WorkflowStepBadge } from '@/components/workflows/workflow-ui';
import { useProjectPath } from '@/hooks/useProjectPath';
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

/**
 * M03/F2: where a project is (colour + text, never colour alone): its step when the trade has project steps and the step
 * is known, else its status. "On hold" and "cancelled" always win.
 */
export function ProjectStatusBadge({ status, step, className }: { status: ProjectStatus; step?: string | null; className?: string }) {
  const { locale } = useLocale();
  const path = useProjectPath();
  const place = path && status !== 'on_hold' && status !== 'cancelled' ? path.placeOf({ _id: '', status, workflowStep: step }) : null;
  const label = place ? path?.label(locale, place) : null;
  if (label && place) return <WorkflowStepBadge label={label} color={path?.color(place)} className={className} />;
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', PROJECT_STATUS_STYLES[status], className)}>
      {projectStatusLabel(locale, status)}
    </span>
  );
}
