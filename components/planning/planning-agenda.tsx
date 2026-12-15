'use client';

import Link from 'next/link';
import { useState } from 'react';

import { ChevronDownIcon, UsersIcon } from 'lucide-react';

import { AbsenceIcon, absenceTypeLabel, formatPlanningDay, LateBadge, ProgressBar } from '@/components/planning/planning-shared';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import type { PlanningPersonRow, PlanningProjectRow } from '@/lib/planning/build-planning';
import type { PlanningGranularity } from '@/lib/planning/constants';
import { agendaDays, type AgendaDay } from '@/lib/planning/view';
import { addDays, startOfWeekDay } from '@/lib/calendar/view';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Texts = (key: string, vars?: Record<string, string | number>) => string;

function SiteCard({ t, project, assigned }: { t: Texts; project: PlanningProjectRow; assigned: number }) {
  const name = `${project.number} ${project.name}`;
  return (
    <li className={cn('rounded-2xl border bg-card p-3 shadow-sm', project.isLate && 'border-2 border-red-700 dark:border-red-300')} data-testid={`planning-site-${project.id}`}>
      <Link href={`/projects/${project.id}`} className="block space-y-2" data-testid={`planning-site-link-${project.id}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-xs text-muted-foreground">{project.supervisor ? t('supervisorLabel', { name: project.supervisor.name }) : t('noSupervisor')}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <ProjectStatusBadge status={project.status} step={project.workflowStep} />
            {project.isLate ? <LateBadge label={t('late')} /> : null}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-xs">
            <UsersIcon className="size-3.5" aria-hidden />
            {t('peopleCount', { count: assigned })}
          </span>
          <ProgressBar value={project.progressPercent} label={t('progressLabel', { name })} className="flex-1" />
        </div>
      </Link>
    </li>
  );
}

function AbsentList({ locale, t, entry, defaultOpen }: { locale: TranslationLocale; t: Texts; entry: AgendaDay; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  if (entry.absent.length === 0) return null;
  const listId = `planning-absent-${entry.day}`;
  return (
    <div className="rounded-xl border bg-muted/30">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between px-3 text-sm font-medium"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        data-testid={`planning-absent-toggle-${entry.day}`}
      >
        {t('absentOn', { count: entry.absent.length })}
        <ChevronDownIcon className={cn('size-4 transition', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <ul id={listId} className="space-y-1.5 px-3 pb-3">
          {entry.absent.map(({ person, type, status, partial }) => {
            return (
              <li key={person.id} className="flex items-center gap-2 text-sm">
                <AbsenceIcon type={type} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{person.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {absenceTypeLabel(locale, type)}
                  {partial ? ` · ${t('halfDayShort')}` : ''}
                  {status === 'pending' ? ` · ${translate(locale, 'absences.statuses.pending')}` : ''}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * M05/F1: planning below 768 px: no wide grid. Day view = a horizontal strip of the week's days (its own scroll
 * area, never the page) + site cards + a collapsible "Absent" list; week / month = the same cards grouped by day.
 */
export function PlanningAgenda({
  locale,
  granularity,
  anchor,
  today,
  days,
  projects,
  people,
  onPickDay,
}: {
  locale: TranslationLocale;
  granularity: PlanningGranularity;
  anchor: string;
  today: string;
  days: readonly string[];
  projects: readonly PlanningProjectRow[];
  people: readonly PlanningPersonRow[];
  onPickDay: (day: string) => void;
}) {
  const t: Texts = (key, vars) => translate(locale, `planning.ui.${key}`, vars);
  const entries = agendaDays(days, projects, people);
  const stripStart = startOfWeekDay(anchor);
  const strip = Array.from({ length: 7 }, (_, index) => addDays(stripStart, index));

  return (
    <div className="space-y-3" data-testid="planning-agenda">
      {granularity === 'day' ? (
        <div className="-mx-1 overflow-x-auto px-1 pb-1" role="region" aria-label={t('dayStrip')} tabIndex={0}>
          <div className="flex gap-1.5">
            {strip.map((day) => (
              <button
                key={day}
                type="button"
                aria-pressed={day === anchor}
                onClick={() => onPickDay(day)}
                className={cn(
                  'flex min-h-14 min-w-12 flex-col items-center justify-center rounded-xl border px-2 text-xs',
                  day === anchor ? 'border-primary bg-primary text-primary-foreground' : 'bg-background',
                  day === today && day !== anchor && 'border-sky-700'
                )}
                data-testid={`planning-strip-${day}`}
              >
                <span>{formatPlanningDay(locale, day, { weekday: 'short' })}</span>
                <span className="text-base font-semibold tabular-nums">{formatPlanningDay(locale, day, { day: 'numeric' })}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {entries.map((entry) => (
        <section key={entry.day} className="space-y-2" aria-labelledby={`planning-day-${entry.day}`} data-testid={`planning-day-${entry.day}`}>
          <h3 id={`planning-day-${entry.day}`} className={cn('text-sm font-semibold first-letter:uppercase', entry.day === today && 'text-sky-800 dark:text-sky-200')}>
            {formatPlanningDay(locale, entry.day, { weekday: 'long', day: 'numeric', month: 'long' })}
            {entry.day === today ? ` · ${t('today')}` : ''}
          </h3>
          {entry.sites.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('noSitesDay')}</p>
          ) : (
            <ul className="space-y-2">
              {entry.sites.map(({ project, assigned }) => (
                <SiteCard key={project.id} t={t} project={project} assigned={assigned} />
              ))}
            </ul>
          )}
          <AbsentList locale={locale} t={t} entry={entry} defaultOpen={granularity === 'day'} />
        </section>
      ))}
    </div>
  );
}
