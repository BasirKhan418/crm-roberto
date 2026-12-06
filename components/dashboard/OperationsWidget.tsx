'use client';

import Link from 'next/link';
import useSWR from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { stepColorClasses } from '@/components/workflows/workflow-ui';
import { useAuthMe } from '@/hooks/useAuthMe';
import { fetchJson } from '@/hooks/useCustomFields';
import type { OperationsPipeline, OperationsSummary } from '@/lib/dashboard/operations';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, isNavPathHidden } from '@/lib/route-access';
import { cn } from '@/lib/utils';

const PIPELINE_PATHS: Record<OperationsPipeline['entity'], string> = { project: '/projects', task: '/tasks', quote: '/quotes' };

function Tile({ href, label, value, alert }: { href: string; label: string; value: number; alert?: string | null }) {
  return (
    <Link href={href} className="min-w-0 rounded-xl border bg-background p-3 transition-colors hover:bg-muted/50">
      <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{label}</span>
      <span className="mt-1 block text-2xl font-semibold tabular-nums">{value}</span>
      {alert ? <span className="block text-xs font-medium text-red-700 dark:text-red-400">{alert}</span> : null}
    </Link>
  );
}

/** The company's daily work in its own words: projects, tasks, appointments, and the steps of its workflows. */
export default function OperationsWidget() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `dashboardOperations.${key}`, vars);
  const { data, error } = useSWR<{ summary: OperationsSummary }>('/api/dashboard/operations', fetchJson, { refreshInterval: 60_000, shouldRetryOnError: false });
  const summary = data?.summary;

  if (error && !summary) return null;
  if (!summary) return <Skeleton className="h-36 w-full rounded-2xl" />;
  if (!summary.projects && !summary.tasks && !summary.appointments && summary.pipelines.length === 0) return null;

  const showSites = !isNavPathHidden('/construction', user?.hiddenModules) && canAccessCrmPath('/construction', user?.role, user?.modulePermissions, user?.featureFlags);

  return (
    <section className="space-y-3 rounded-2xl border bg-card p-3 shadow-sm sm:p-4" aria-labelledby="dashboard-operations" data-testid="dashboard-operations">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dashboard-operations" className="text-base font-semibold">{t('title')}</h2>
        {showSites ? (
          <Link href="/construction" className="inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline">
            {translate(locale, 'construction.nav')}
          </Link>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {summary.projects ? <Tile href="/projects" label={t('activeProjects')} value={summary.projects.active} alert={summary.projects.late ? t('late', { count: summary.projects.late }) : null} /> : null}
        {summary.tasks ? <Tile href="/tasks" label={t('openTasks')} value={summary.tasks.open} alert={summary.tasks.overdue ? t('late', { count: summary.tasks.overdue }) : null} /> : null}
        {summary.tasks ? <Tile href="/tasks" label={t('tasksToday')} value={summary.tasks.today} /> : null}
        {summary.appointments ? <Tile href="/calendar" label={t('appointmentsToday')} value={summary.appointments.today} /> : null}
      </div>
      {summary.pipelines.map((pipeline) => (
        <div key={pipeline.entity} className="space-y-1.5" data-testid={`dashboard-pipeline-${pipeline.entity}`}>
          <h3 className="text-sm font-medium">
            <Link href={PIPELINE_PATHS[pipeline.entity]} className="hover:underline">{pipeline.name[locale] || pipeline.name.en}</Link>
          </h3>
          <ol className="flex flex-wrap gap-1.5">
            {pipeline.steps.map((step) => (
              <li key={step.key} className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs', step.count === 0 && 'text-muted-foreground')}>
                <span className={cn('size-2 shrink-0 rounded-full', stepColorClasses(step.color).dot)} aria-hidden />
                <span className="truncate">{step.label[locale] || step.label.en}</span>
                <span className="font-semibold tabular-nums">{step.count}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
