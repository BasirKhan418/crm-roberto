'use client';

import { useEffect, useMemo, useState } from 'react';

import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon } from 'lucide-react';

import { AssignDialog, type AssignDraft } from '@/components/planning/assign-dialog';
import { PeopleGrid } from '@/components/planning/people-grid';
import { PlanningAgenda } from '@/components/planning/planning-agenda';
import { formatPlanningDay, formatPlanningRange } from '@/components/planning/planning-shared';
import { SitesGrid } from '@/components/planning/sites-grid';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import KpiCards from '@/components/ui/KpiCards';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { replaceQueryParam } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { usePlanning } from '@/hooks/usePlanning';
import { useTaskAssignees } from '@/hooks/useTasks';
import { businessToday, isDayString } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import { PLANNING_GRANULARITIES, type PlanningGranularity } from '@/lib/planning/constants';
import { defaultAssignmentDay, planningRange, readPlanningQuery, shiftPlanningAnchor, type PlanningMode } from '@/lib/planning/view';
import { PROJECT_STATUSES } from '@/lib/projects/status';
import { useActiveWorkflow } from '@/hooks/useWorkflows';

const MOBILE_QUERY = '(max-width: 767px)';

export type PlanningPermissions = { canAssign: boolean; canViewUsers: boolean; canViewTasks: boolean };

/**
 * M05/F1: the /planning workspace (mounted after the auth check, so reading the viewport and the query string in
 * state initialisers is hydration-safe). View, day and mode live in the query string (?view=&date=&mode=).
 */
export function PlanningWorkspace({ permissions, initialQuery }: { permissions: PlanningPermissions; initialQuery: { view: string | null; date: string | null; mode: string | null } }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `planning.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const today = businessToday();
  const [initial] = useState(() =>
    readPlanningQuery(initialQuery, today, typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches ? 'day' : 'week')
  );
  const [granularity, setGranularity] = useState<PlanningGranularity>(initial.granularity);
  const [anchor, setAnchor] = useState(initial.anchor);
  const [mode, setMode] = useState<PlanningMode>(initial.mode);
  const [supervisorId, setSupervisorId] = useState('');
  const [status, setStatus] = useState('');
  // Test report v3 C3: with a chantier journey the filter lists its steps (plus « En pause » / « Annulé »).
  const [step, setStep] = useState('');
  const { workflow: journey } = useActiveWorkflow('project');
  const journeySteps = useMemo(() => [...(journey?.steps ?? [])].sort((a, b) => a.order - b.order), [journey]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<AssignDraft | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { users: companyUsers } = useCompanyUsers(permissions.canViewUsers);
  const assignees = useTaskAssignees(!permissions.canViewUsers && permissions.canViewTasks);
  const supervisors = companyUsers ?? assignees ?? [];

  const range = planningRange(granularity, anchor);
  const { planning, isLoading, isValidating, error, mutate } = usePlanning({
    ...range,
    granularity,
    supervisorId: supervisorId || null,
    status: status || null,
    step: step || null,
    search: search || null,
  });
  const days = useMemo(() => planning?.buckets.map((bucket) => bucket.start) ?? [], [planning]);
  const dataToday = planning?.range.today ?? today;

  function update(next: { granularity?: PlanningGranularity; anchor?: string; mode?: PlanningMode }) {
    const nextGranularity = next.granularity ?? granularity;
    const nextAnchor = next.anchor ?? anchor;
    const nextMode = next.mode ?? mode;
    setGranularity(nextGranularity);
    setAnchor(nextAnchor);
    setMode(nextMode);
    replaceQueryParam('view', nextGranularity);
    replaceQueryParam('date', nextAnchor === today ? null : nextAnchor);
    replaceQueryParam('mode', nextMode === 'sites' ? null : nextMode);
  }

  const periodLabel = (() => {
    if (granularity === 'day') return formatPlanningDay(locale, range.from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (granularity === 'month') return formatPlanningDay(locale, range.from, { month: 'long', year: 'numeric' });
    return formatPlanningRange(locale, range.from, range.to);
  })();

  function openAssign(personId: string, projectId: string | null) {
    const person = planning?.people.find((row) => row.id === personId);
    if (!person) return;
    setDraft({ personId, personName: person.name, projectId, day: defaultAssignmentDay(range, dataToday) });
  }

  const totals = planning?.totals;
  const hasFilters = Boolean(supervisorId || status || step || search);
  const empty = planning ? (mode === 'people' && !isMobile ? planning.people.length === 0 : planning.projects.length === 0) : false;

  return (
    <div className="space-y-4" data-testid="planning-workspace">
      <KpiCards
        locale={locale}
        loading={!planning && isLoading}
        skeletonCount={5}
        cols={4}
        cards={[
          { key: 'active', label: t('kpi.active'), count: totals?.activeSites ?? 0, variant: 'blue', icon: 'bar-chart', testId: 'planning-kpi-active' },
          { key: 'upcoming', label: t('kpi.upcoming'), count: totals?.upcomingSites ?? 0, variant: 'slate', icon: 'clock', testId: 'planning-kpi-upcoming' },
          { key: 'assigned', label: t('kpi.assigned'), count: totals?.assignedEmployees ?? 0, variant: 'green', icon: 'check-circle', testId: 'planning-kpi-assigned' },
          { key: 'absent', label: t('kpi.absent'), count: totals?.absentToday ?? 0, variant: 'orange', icon: 'alert-triangle', testId: 'planning-kpi-absent' },
          { key: 'available', label: t('kpi.available'), count: totals?.availableToday ?? 0, variant: 'default', icon: 'thumbs-up', testId: 'planning-kpi-available' },
        ]}
      />

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" aria-label={t('previous')} onClick={() => update({ anchor: shiftPlanningAnchor(granularity, anchor, -1) })} data-testid="planning-prev">
              <ChevronLeftIcon className="size-4" aria-hidden />
            </Button>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => update({ anchor: today })} data-testid="planning-today">
              {t('today')}
            </Button>
            <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" aria-label={t('next')} onClick={() => update({ anchor: shiftPlanningAnchor(granularity, anchor, 1) })} data-testid="planning-next">
              <ChevronRightIcon className="size-4" aria-hidden />
            </Button>
          </div>
          <h2 className="text-base font-semibold first-letter:uppercase" aria-live="polite" data-testid="planning-period">
            {periodLabel}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-background p-1" role="group" aria-label={t('viewLabel')}>
            {PLANNING_GRANULARITIES.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={granularity === value ? 'default' : 'ghost'}
                aria-pressed={granularity === value}
                className="min-h-11 sm:min-h-8"
                onClick={() => update({ granularity: value })}
                data-testid={`planning-view-${value}`}
              >
                {t(`views.${value}`)}
              </Button>
            ))}
          </div>
          {!isMobile ? (
            <div className="inline-flex rounded-lg border bg-background p-1" role="group" aria-label={t('modeLabel')}>
              {(['sites', 'people'] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={mode === value ? 'default' : 'ghost'}
                  aria-pressed={mode === value}
                  className="min-h-8"
                  onClick={() => update({ mode: value })}
                  data-testid={`planning-mode-${value}`}
                >
                  {t(`modes.${value}`)}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {isMobile ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full justify-between"
          aria-expanded={filtersOpen}
          aria-controls="planning-filters"
          onClick={() => setFiltersOpen((value) => !value)}
          data-testid="planning-filters-toggle"
        >
          {hasFilters ? t('filtersActive') : t('filters')}
          <ChevronDownIcon className={filtersOpen ? 'size-4 rotate-180 transition' : 'size-4 transition'} aria-hidden />
        </Button>
      ) : null}

      <div id="planning-filters" className={isMobile && !filtersOpen ? 'hidden' : 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4'}>
        <div className="space-y-1.5">
          <Label htmlFor="planning-date">{t('dateField')}</Label>
          <Input
            id="planning-date"
            type="date"
            className="h-10"
            value={anchor}
            onChange={(event) => {
              if (isDayString(event.target.value)) update({ anchor: event.target.value });
            }}
            data-testid="planning-date"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="planning-supervisor">{t('supervisorFilter')}</Label>
          <select id="planning-supervisor" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={supervisorId} onChange={(event) => setSupervisorId(event.target.value)} data-testid="planning-supervisor">
            <option value="">{t('allSupervisors')}</option>
            {supervisors.map((user) => (
              <option key={user._id} value={user._id}>
                {user.name}
              </option>
            ))}
          </select>
        </div>
        {journeySteps.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor="planning-status">{translate(locale, 'construction.charts.step')}</Label>
            <select
              id="planning-status"
              className="h-10 w-full rounded-md border bg-background px-2 text-sm"
              value={step ? `step:${step}` : status ? `status:${status}` : ''}
              onChange={(event) => {
                const [kind, value = ''] = event.target.value.split(':');
                setStep(kind === 'step' ? value : '');
                setStatus(kind === 'status' ? value : '');
              }}
              data-testid="planning-status"
            >
              <option value="">{translate(locale, 'construction.charts.allSteps')}</option>
              {journeySteps.map((item) => (
                <option key={item.key} value={`step:${item.key}`}>
                  {item.label[locale] || item.label.fr || item.key}
                </option>
              ))}
              <option value="status:on_hold">{translate(locale, 'projects.statuses.on_hold')}</option>
              <option value="status:cancelled">{translate(locale, 'projects.statuses.cancelled')}</option>
            </select>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="planning-status">{t('statusFilter')}</Label>
            <select id="planning-status" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={status} onChange={(event) => setStatus(event.target.value)} data-testid="planning-status">
              <option value="">{t('allStatuses')}</option>
              {PROJECT_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {translate(locale, `projects.statuses.${value}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="planning-search">{t('search')}</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="planning-search" className="h-10 pl-9" maxLength={100} value={searchInput} placeholder={t('searchPlaceholder')} onChange={(event) => setSearchInput(event.target.value)} data-testid="planning-search" />
          </div>
        </div>
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()} data-testid="planning-retry">
            {t('retry')}
          </Button>
        </div>
      ) : !planning ? (
        <div className="space-y-2" role="status" aria-busy="true" aria-label={t('loading')}>
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : empty ? (
        <EmptyState message={hasFilters ? t('emptyFiltered') : mode === 'people' && !isMobile ? t('emptyPeople') : t('empty')} />
      ) : (
        <div className={isValidating ? 'opacity-80 transition-opacity' : undefined} aria-busy={isValidating}>
          {isMobile ? (
            <PlanningAgenda
              locale={locale}
              granularity={planning.range.granularity}
              anchor={anchor}
              today={dataToday}
              days={days}
              projects={planning.projects}
              people={planning.people}
              onPickDay={(day) => update({ anchor: day })}
            />
          ) : mode === 'people' ? (
            <PeopleGrid
              locale={locale}
              people={planning.people}
              sites={planning.assignableSites ?? planning.projects}
              labels={planning.projectLabels}
              days={days}
              today={dataToday}
              granularity={planning.range.granularity}
              canAssign={permissions.canAssign}
              onAssign={openAssign}
            />
          ) : (
            <SitesGrid locale={locale} projects={planning.projects} days={days} today={dataToday} granularity={planning.range.granularity} />
          )}
        </div>
      )}

      {draft && planning ? (
        <AssignDialog
          draft={draft}
          sites={planning.assignableSites ?? planning.projects}
          onOpenChange={(open) => {
            if (!open) setDraft(null);
          }}
          onSaved={() => void mutate()}
        />
      ) : null}
    </div>
  );
}
