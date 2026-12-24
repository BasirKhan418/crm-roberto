'use client';

import { Suspense, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { LockIcon, RefreshCwIcon } from 'lucide-react';

import DashboardAlerts from '@/components/construction/DashboardAlerts';
import DashboardFilters from '@/components/construction/DashboardFilters';
import { projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import DashboardKpis, { type KpiAction } from '@/components/construction/DashboardKpis';
import DashboardProjects from '@/components/construction/DashboardProjects';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useConstructionDashboard } from '@/hooks/useConstructionDashboard';
import {
  activeKpiAction,
  applyQuickToggle,
  buildDashboardApiParams,
  buildDashboardPageParams,
  countActiveFilters,
  displayedPeriod,
  formatDashboardInstant,
  nextSort,
  parseDashboardPageParams,
  resetFilters,
  withFilters,
  type DashboardPageFilters,
} from '@/lib/construction/dashboard-query';
import type { DashboardSort } from '@/lib/construction/dashboard-types';
import { apiMessageText } from '@/hooks/business-query';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

// M08/F6: charts sit below the fold; loaded on the client only so they never weigh on the LCP.
const DashboardCharts = dynamic(() => import('@/components/construction/DashboardCharts'), {
  ssr: false,
  loading: () => <Skeleton className="h-64 w-full rounded-2xl" aria-hidden />,
});

const PAGE_PATH = '/construction';
const PROJECTS_SECTION_ID = 'cd-projects-section';

function scrollToProjects() {
  document.getElementById(PROJECTS_SECTION_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function AccessCard({ landing }: { landing: string }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `construction.${key}`);
  return (
    <div data-testid="cd-access-denied" className="mx-auto mt-6 max-w-md rounded-2xl border bg-card p-6 text-center shadow-sm">
      <LockIcon className="mx-auto size-8 text-muted-foreground" aria-hidden />
      <h2 className="mt-3 font-heading text-lg font-semibold">{t('access.title')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('access.body')}</p>
      <Button asChild variant="outline" className="mt-4 h-11">
        <Link href={landing}>{t('access.back')}</Link>
      </Button>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <Skeleton className="h-16 w-full rounded-2xl" />
      <Skeleton className="h-24 w-full rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-2xl" />
    </div>
  );
}

function ConstructionDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `construction.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();

  const filters = useMemo(() => parseDashboardPageParams(searchParams), [searchParams]);
  const apiQuery = buildDashboardApiParams(filters).toString();
  const canView = canAccessCrmPath(PAGE_PATH, user?.role, user?.modulePermissions, user?.featureFlags);
  const access = (moduleKey: 'users' | 'clients' | 'projects', action: 'view' | 'create') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });

  const { data, error, isValidating, mutate } = useConstructionDashboard(apiQuery, !authLoading && Boolean(user) && canView);

  /**
   * Applies an update to the filters CURRENTLY in the URL (never a stale render's copy); asOf is kept (M08-D12).
   * Native history.replaceState (integrated with useSearchParams by the Next router): a filter change is client-only,
   * no RSC round-trip, and a link prefetch or refresh in flight can no longer swallow it (seen with router.replace:
   * a click on "Delayed" right after the page settled left the URL unchanged).
   */
  const applyFilters = useCallback((update: (current: DashboardPageFilters) => DashboardPageFilters) => {
    const current = parseDashboardPageParams(new URLSearchParams(window.location.search));
    const query = buildDashboardPageParams(update(current)).toString();
    window.history.replaceState(null, '', query ? `${PAGE_PATH}?${query}` : PAGE_PATH);
  }, []);

  const echoedSort = data?.filters ? { sort: data.filters.sort, order: data.filters.order } : undefined;

  function handleKpiAction(action: KpiAction) {
    // Active / Upcoming / Delayed tiles = the quick toggles (same toggle semantics, tile rendered aria-pressed);
    // money tiles sort the table; every tile then scrolls to the table.
    if (action === 'active' || action === 'upcoming' || action === 'delayed') applyFilters((current) => applyQuickToggle(current, action));
    else if (action === 'notInvoiced') applyFilters((current) => withFilters(current, { sort: 'completedNotInvoicedHT', order: 'desc' }));
    else if (action === 'contract') applyFilters((current) => withFilters(current, { sort: 'contractualHT', order: 'desc' }));
    scrollToProjects();
  }

  if (authLoading || !user) {
    return (
      <CrmShell title={t('title')} contentClassName="gap-4 px-4 py-3 lg:px-6 lg:py-4">
        <PageSkeleton />
      </CrmShell>
    );
  }

  const landing = getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules);
  if (!canView || error?.status === 403) {
    return (
      <CrmShell title={t('title')} contentClassName="gap-4 px-4 py-3 lg:px-6 lg:py-4">
        <AccessCard landing={landing === PAGE_PATH ? '/profile' : landing} />
      </CrmShell>
    );
  }

  const asOf = formatDashboardInstant(locale, data?.asOf);
  const generated = formatDashboardInstant(locale, data?.generatedAt);
  const hasUserFilters = countActiveFilters(filters) > 0;
  const isEmpty = data ? data.projects.pagination.total === 0 && !hasUserFilters : false;
  const canCreateProjects = access('projects', 'create');

  return (
    <CrmShell title={t('title')} contentClassName="gap-4 px-4 py-3 lg:px-6 lg:py-4">
      <div data-testid="cd-page" className="flex min-w-0 flex-col gap-4">
        <header className="flex flex-col gap-3 rounded-2xl bg-card/70 p-3 shadow-sm sm:p-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{t('title')}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
            {/* Client report 24 Dec 2026 P2-19: the chantiers every tile covers. */}
            {data ? (
              <p className="mt-1 text-xs font-medium text-foreground/80" data-testid="cd-scope">
                {t(data.filters.supervisorId || data.filters.clientId || data.filters.search ? 'page.scopeFiltered' : 'page.scope', { statuses: data.filters.status.map((status) => projectStatusLabel(locale, status).toLowerCase()).join(', ') })}
              </p>
            ) : null}
            <p className="mt-1 min-h-5 text-xs text-muted-foreground" data-testid="cd-as-of">
              {asOf ? t('page.asOf', { date: asOf.date }) : null}
              {generated ? ` · ${t('page.updatedAt', { time: generated.time })}` : null}
            </p>
          </div>
          <Button type="button" variant="outline" className="h-11 self-start md:h-9 md:self-auto" data-testid="cd-refresh" disabled={isValidating} onClick={() => void mutate()}>
            <RefreshCwIcon className={isValidating ? 'size-4 animate-spin motion-reduce:animate-none' : 'size-4'} aria-hidden />
            {isValidating ? t('page.refreshing') : t('page.refresh')}
          </Button>
        </header>

        <DashboardFilters
          filters={filters}
          period={displayedPeriod(filters, data?.filters?.period, new Date())}
          onChange={applyFilters}
          canViewUsers={access('users', 'view')}
          canViewClients={access('clients', 'view')}
        />

        {error ? (
          <div className="space-y-2" data-testid="cd-error">
            <ErrorMessage message={apiMessageText(locale, error.message, 'construction.page.loadFailed')} />
            <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => void mutate()} data-testid="cd-retry">
              {t('page.retry')}
            </Button>
          </div>
        ) : null}

        {error && !data ? null : isEmpty ? (
          <div data-testid="cd-empty">
            <EmptyState message={t('empty.noProjects')} actionLabel={canCreateProjects ? t('empty.goToProjects') : undefined} onAction={() => router.push('/projects')} />
          </div>
        ) : (
          <>
            <div>
              <DashboardKpis kpis={data?.kpis} onAction={handleKpiAction} upcomingDays={data?.filters.upcomingDays} statuses={data?.filters.status} activeAction={activeKpiAction(filters)} />
            </div>
            <div>
              <DashboardAlerts alerts={data?.alerts} asOf={data?.asOf} />
            </div>
            <section id={PROJECTS_SECTION_ID} aria-labelledby="cd-projects-heading" className="scroll-mt-4 space-y-3">
              <h2 id="cd-projects-heading" className="font-heading text-lg font-semibold">
                {t('page.projectsSection')}
              </h2>
              <DashboardProjects
                projects={data?.projects}
                filters={filters}
                echoedSort={echoedSort}
                onSort={(sort: DashboardSort) => applyFilters((current) => nextSort(current, sort, echoedSort))}
                onPage={(page) => {
                  applyFilters((current) => withFilters(current, { page }));
                  scrollToProjects();
                }}
                onReset={() => applyFilters(resetFilters)}
              />
            </section>
            <div>
              <DashboardCharts charts={data?.charts} />
            </div>
          </>
        )}
      </div>
    </CrmShell>
  );
}

export default function ConstructionDashboardPage() {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-72 rounded-2xl" aria-hidden />}>
      <ConstructionDashboardContent />
    </Suspense>
  );
}
