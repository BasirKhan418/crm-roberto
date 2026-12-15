'use client';

import Link from 'next/link';
import type { CSSProperties } from 'react';

import { PersonInitials, ProgressBar, LateBadge, formatPlanningDay } from '@/components/planning/planning-shared';
import { PROJECT_STATUS_STYLES, ProjectStatusBadge, projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import { stepColorClasses } from '@/components/workflows/workflow-ui';
import { useProjectPath, type ProjectPath } from '@/hooks/useProjectPath';
import type { PlanningProjectRow } from '@/lib/planning/build-planning';
import type { PlanningGranularity } from '@/lib/planning/constants';
import { barSpan } from '@/lib/planning/view';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** Minimum column width per view: a day fills the row, a week has readable counts, a month stays compact. */
export const COLUMN_MIN_WIDTH: Record<PlanningGranularity, string> = { day: '12rem', week: '4.5rem', month: '2rem' };
export const INFO_COLUMN_WIDTH = '19rem';

export function gridTemplate(granularity: PlanningGranularity, columns: number): CSSProperties {
  return { gridTemplateColumns: `${INFO_COLUMN_WIDTH} repeat(${columns}, minmax(${COLUMN_MIN_WIDTH[granularity]}, 1fr))` };
}

/** Header row of day columns (weekday + day number; month view only the number). */
export function DayHeader({ locale, days, today, granularity }: { locale: TranslationLocale; days: readonly string[]; today: string; granularity: PlanningGranularity }) {
  return (
    <>
      {days.map((day) => (
        <div
          key={day}
          className={cn(
            'border-l px-1 py-1.5 text-center text-[11px] leading-tight text-muted-foreground',
            day === today && 'bg-sky-50 font-semibold text-sky-900 dark:bg-sky-950 dark:text-sky-100'
          )}
        >
          {granularity === 'month' ? (
            <>
              <span className="block">{formatPlanningDay(locale, day, { weekday: 'narrow' })}</span>
              <span className="block tabular-nums">{formatPlanningDay(locale, day, { day: 'numeric' })}</span>
            </>
          ) : (
            formatPlanningDay(locale, day, granularity === 'day' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' })
          )}
        </div>
      ))}
    </>
  );
}

type BarLook = { key: string; label: string; className: string; dot: string };

const STATUS_DOTS: Record<PlanningProjectRow['status'], string> = {
  draft: 'bg-slate-500',
  planned: 'bg-sky-600',
  in_progress: 'bg-amber-500',
  on_hold: 'bg-violet-600',
  completed: 'bg-emerald-600',
  cancelled: 'bg-rose-600',
};

/** Test report v3 I19: a bar takes the colour of the chantier's step (its status when the trade has no steps). */
function barLook(locale: TranslationLocale, path: ProjectPath | null, project: PlanningProjectRow): BarLook {
  const place = path ? path.placeOf({ _id: project.id, status: project.status, workflowStep: project.workflowStep }) : '';
  const label = path && place ? path.label(locale, place) : null;
  if (path && place && label) {
    const colors = stepColorClasses(path.color(place));
    return { key: `step:${place}`, label, className: cn('border', colors.badge), dot: colors.dot };
  }
  return { key: `status:${project.status}`, label: projectStatusLabel(locale, project.status), className: PROJECT_STATUS_STYLES[project.status], dot: STATUS_DOTS[project.status] };
}

/** The colours the bars use, in the order of the chantier journey. */
function legendOf(locale: TranslationLocale, path: ProjectPath | null, projects: readonly PlanningProjectRow[]): BarLook[] {
  const looks = new Map<string, BarLook>();
  for (const project of projects) {
    const look = barLook(locale, path, project);
    if (!looks.has(look.key)) looks.set(look.key, look);
  }
  const order = path ? path.steps.map((step) => `step:${step.key}`) : [];
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  return [...looks.values()].sort((a, b) => rank(a.key) - rank(b.key));
}

/**
 * M05/F1: desktop "Sites" view, a Gantt-like grid. One row per site (number, name, client, city, supervisor, status,
 * progress with its % text); the bar spans the site's dates inside the range and links to the project; each day cell
 * shows how many people are planned. Late sites get a red outline AND a "Late" label (never colour alone).
 */
export function SitesGrid({
  locale,
  projects,
  days,
  today,
  granularity,
}: {
  locale: TranslationLocale;
  projects: readonly PlanningProjectRow[];
  days: readonly string[];
  today: string;
  granularity: PlanningGranularity;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `planning.ui.${key}`, vars);
  const template = gridTemplate(granularity, days.length);
  const path = useProjectPath();
  const legend = legendOf(locale, path, projects);

  return (
    <div className="space-y-2">
      {legend.length > 0 ? (
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label={t('legend')} data-testid="planning-legend">
          {legend.map((look) => (
            <li key={look.key} className="inline-flex items-center gap-1.5">
              <span className={cn('size-2.5 rounded-sm', look.dot)} aria-hidden />
              {look.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative overflow-x-auto rounded-xl border bg-card" role="region" aria-label={t('sitesGridLabel')} tabIndex={0} data-testid="planning-sites-grid">
        <div className="min-w-max">
          <div className="sticky top-0 z-20 grid border-b bg-card" style={template}>
            <div className="sticky left-0 z-10 bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground">{t('siteColumn')}</div>
            <DayHeader locale={locale} days={days} today={today} granularity={granularity} />
          </div>
          <ul>
            {projects.map((project) => {
              const span = barSpan(project, days);
              const name = `${project.number} ${project.name}`;
              const look = barLook(locale, path, project);
              return (
                <li
                  key={project.id}
                  className={cn('grid border-b last:border-b-0', project.isLate && 'outline-2 -outline-offset-2 outline-red-700 dark:outline-red-300')}
                  style={template}
                  data-testid={`planning-site-${project.id}`}
                >
                  <div className="sticky left-0 z-10 space-y-1 bg-card px-3 py-2" style={{ gridRow: 1, gridColumn: 1 }}>
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/projects/${project.id}`} className="min-w-0 hover:text-primary" data-testid={`planning-site-link-${project.id}`}>
                        <span className="block truncate text-sm font-semibold">{name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{[project.clientName, project.siteCity].filter(Boolean).join(' · ') || t('noClient')}</span>
                      </Link>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <ProjectStatusBadge status={project.status} step={project.workflowStep} />
                        {project.isLate ? <LateBadge label={t('late')} /> : null}
                        {project.upcoming ? <span className="text-[10px] font-medium text-muted-foreground">{t('upcoming')}</span> : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {project.supervisor ? (
                        <span className="flex min-w-0 items-center gap-1.5 text-xs" title={t('supervisorLabel', { name: project.supervisor.name })}>
                          <PersonInitials name={project.supervisor.name} className="size-6" />
                          <span className="truncate">{project.supervisor.name}</span>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('noSupervisor')}</span>
                      )}
                      <ProgressBar value={project.progressPercent} label={t('progressLabel', { name })} className="ml-auto w-28" />
                    </div>
                  </div>
                  {days.map((day, index) => (
                    <div key={day} className={cn('border-l', day === today && 'bg-sky-50/60 dark:bg-sky-950/40')} style={{ gridRow: 1, gridColumn: index + 2 }} aria-hidden />
                  ))}
                  {span ? (
                    <Link
                      href={`/projects/${project.id}`}
                      className={cn('z-0 mx-0.5 mt-2 flex h-7 min-w-0 items-center self-start overflow-hidden rounded-md px-2 text-xs font-medium hover:brightness-95', look.className)}
                      style={{ gridRow: 1, gridColumn: `${span.start + 2} / ${span.end + 3}` }}
                      aria-label={`${t('openSite', { name })} · ${look.label}`}
                      title={`${name} · ${look.label}`}
                      data-testid={`planning-bar-${project.id}`}
                      data-look={look.key}
                    >
                      <span className="truncate" aria-hidden>
                        {project.name}
                      </span>
                    </Link>
                  ) : null}
                  {project.assignedCountByBucket.map((count, index) =>
                    count > 0 ? (
                      <span
                        key={days[index] ?? index}
                        className="pointer-events-none z-10 mb-1.5 self-end justify-self-center rounded-full border bg-background px-1.5 text-[11px] font-semibold tabular-nums"
                        style={{ gridRow: 1, gridColumn: index + 2 }}
                        data-testid={`planning-count-${project.id}-${days[index]}`}
                      >
                        <span aria-hidden>{count}</span>
                        <span className="sr-only">{t('assignedOn', { count, date: formatPlanningDay(locale, days[index], { weekday: 'long', day: 'numeric', month: 'long' }) })}</span>
                      </span>
                    ) : null
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
