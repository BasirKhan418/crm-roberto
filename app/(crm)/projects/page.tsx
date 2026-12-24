'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, Columns3Icon, FilterIcon, PlusIcon, RotateCcwIcon, SearchIcon, TableIcon, TrendingUpIcon } from 'lucide-react';
import { toast } from 'sonner';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import CrmShell from '@/components/crm-shell';
import { CustomFieldsFilterBar } from '@/components/custom-fields/CustomFieldsFilterBar';
import { CustomFieldCardValues, CustomFieldCells, CustomFieldHeads, useCustomFieldColumns } from '@/components/custom-fields/customFieldColumns';
import { ProjectBoard } from '@/components/projects/ProjectBoard';
import { ProjectForm, type ProjectFormDefaults } from '@/components/projects/ProjectForm';
import { ProjectStatusBadge, projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ProjectProgressBar } from '@/components/projects/ProjectProgressBar';
import { WorkflowStepBadge } from '@/components/workflows/workflow-ui';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { replaceQueryParam } from '@/hooks/business-query';
import { useTermFor } from '@/hooks/useTerm';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useClients } from '@/hooks/useClients';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useCustomFieldFilters, WORKFLOW_STEP_FILTER } from '@/hooks/useCustomFieldFilters';
import { SIDE_STATES, useProjectPath, type ProjectPath } from '@/hooks/useProjectPath';
import { useProjects, type ProjectListItem, type ProjectStatus } from '@/hooks/useProjects';
import { findStep } from '@/lib/workflows/engine';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import type { PermissionModuleKey } from '@/lib/permissions';
import { allowedProjectStatuses, PROJECT_STATUSES, type ProjectStatusValue } from '@/lib/projects/status';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

const VIEW_STORAGE_KEY = 'crm.projects.viewMode.v1';
const PAGE_SIZE = 20;
const BOARD_SIZE = 100;

type SortField = 'updatedAt' | 'number' | 'name' | 'startDate' | 'endDate' | 'budget' | 'progress';
type Filters = { statuses: ProjectStatus[]; clientId: string; supervisorId: string; memberId: string; dateFrom: string; dateTo: string };
const EMPTY_FILTERS: Filters = { statuses: [], clientId: '', supervisorId: '', memberId: '', dateFrom: '', dateTo: '' };

function FilterFields({
  filters,
  onChange,
  clients,
  users,
  path,
  step,
  onStep,
}: {
  filters: Filters;
  onChange: (next: Filters) => void;
  /** The trade's project steps: they replace the statuses. */
  path: ProjectPath | null;
  step: string | null;
  onStep: (step: string | null) => void;
  clients: Array<{ _id: string; fullName: string }> | null;
  users: Array<{ _id: string; name: string }> | null;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projects.ui.${key}`);
  const selectClass = 'h-10 w-full rounded-md border bg-background px-2 text-sm';
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t(path ? 'colStep' : 'status')}</legend>
        <div className="flex flex-wrap gap-1.5">
          {(path?.steps ?? []).map((item) => {
            const active = step === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                data-testid={`project-filter-step-${item.key}`}
                onClick={() => onStep(active ? null : item.key)}
                className={cn('min-h-9 rounded-full border px-2 transition-colors', active ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'bg-background hover:bg-muted')}
              >
                <WorkflowStepBadge label={path?.label(locale, item.key) ?? item.key} color={item.color} className="border-0 bg-transparent px-1 dark:bg-transparent" />
              </button>
            );
          })}
          {(path ? SIDE_STATES : PROJECT_STATUSES).map((status) => {
            const active = filters.statuses.includes(status);
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                data-testid={`project-filter-status-${status}`}
                onClick={() =>
                  onChange({ ...filters, statuses: active ? filters.statuses.filter((value) => value !== status) : [...filters.statuses, status] })
                }
                className={cn(
                  'min-h-9 rounded-full border px-3 text-xs font-medium transition-colors',
                  active ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'
                )}
              >
                {projectStatusLabel(locale, status)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {clients ? (
          <div className="space-y-1">
            <Label htmlFor="project-filter-client" className="text-xs">{t('client')}</Label>
            <select id="project-filter-client" className={selectClass} value={filters.clientId} onChange={(event) => onChange({ ...filters, clientId: event.target.value })}>
              <option value="">{t('allClients')}</option>
              {clients.map((client) => (
                <option key={client._id} value={client._id}>
                  {client.fullName}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {users ? (
          <>
            <div className="space-y-1">
              <Label htmlFor="project-filter-manager" className="text-xs">{t('manager')}</Label>
              <select id="project-filter-manager" className={selectClass} value={filters.supervisorId} onChange={(event) => onChange({ ...filters, supervisorId: event.target.value })}>
                <option value="">{t('anyone')}</option>
                {users.map((user) => (
                  <option key={user._id} value={user._id}>
                    {user.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="project-filter-member" className="text-xs">{t('member')}</Label>
              <select id="project-filter-member" className={selectClass} value={filters.memberId} onChange={(event) => onChange({ ...filters, memberId: event.target.value })}>
                <option value="">{t('anyone')}</option>
                {users.map((user) => (
                  <option key={user._id} value={user._id}>
                    {user.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor="project-filter-from" className="text-xs">{t('dateFrom')}</Label>
          <Input id="project-filter-from" type="date" value={filters.dateFrom} onChange={(event) => onChange({ ...filters, dateFrom: event.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="project-filter-to" className="text-xs">{t('dateTo')}</Label>
          <Input id="project-filter-to" type="date" value={filters.dateTo} onChange={(event) => onChange({ ...filters, dateTo: event.target.value })} />
        </div>
      </div>
    </div>
  );
}

const cityOf = (project: ProjectListItem): string => (typeof project.siteAddress?.city === 'string' ? project.siteAddress.city : '');

/** A column title that sorts the list: first click ascending, then descending. */
function SortHead({ field, sort, onSort, label, className }: { field: SortField; sort: { by: SortField; order: 'asc' | 'desc' }; onSort: (field: SortField) => void; label: string; className?: string }) {
  const active = sort.by === field;
  const Icon = !active ? ArrowUpDownIcon : sort.order === 'asc' ? ArrowUpIcon : ArrowDownIcon;
  return (
    <TableHead className={className} aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="inline-flex min-h-9 items-center gap-1 font-medium hover:text-foreground" onClick={() => onSort(field)} data-testid={`project-sort-${field}`}>
        {label}
        <Icon className={cn('size-3.5', !active && 'opacity-40')} aria-hidden />
      </button>
    </TableHead>
  );
}

export default function ProjectsPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const { user, loading: authLoading } = useAuthMe();
  // M09/F1: company terminology (unchanged labels without one).
  const { termLabel, termOr } = useTermFor(user?.terminology);
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = access('projects', 'view');
  const canCreate = access('projects', 'create');
  const canEdit = access('projects', 'edit');
  const canViewFinancials = access('projectFinancials', 'view');
  const canViewClients = access('clients', 'view');

  const [view, setView] = useState<'table' | 'board'>('table');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [formDefaults, setFormDefaults] = useState<ProjectFormDefaults | undefined>(undefined);
  const cfFilters = useCustomFieldFilters();
  const cfColumns = useCustomFieldColumns<ProjectListItem>('project');
  const path = useProjectPath();
  const [sort, setSort] = useState<{ by: SortField; order: 'asc' | 'desc' }>({ by: 'updatedAt', order: 'desc' });
  // Client report B8: dropping a project on the final step (Clôturé) asks first.
  const [closing, setClosing] = useState<{ project: ProjectListItem; to: string } | null>(null);
  const { clients } = useClients();
  const { users } = useCompanyUsers(!authLoading && canView);

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  // `/projects?new=1` (dashboard quick action) opens the creation form once, then leaves the URL clean.
  useEffect(() => {
    if (authLoading || !canCreate) return;
    const query = new URLSearchParams(window.location.search);
    if (query.get('new') !== '1') return;
    // Garage: "New repair order" from a vehicle page prefills its customer and vehicle.
    setFormDefaults({ clientId: query.get('clientId'), vehicleId: query.get('vehicleId') });
    setFormOpen(true);
    replaceQueryParam('new', null);
    replaceQueryParam('clientId', null);
    replaceQueryParam('vehicleId', null);
  }, [authLoading, canCreate]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (stored === 'table' || stored === 'board') setView(stored);
    } catch {
      // storage unavailable
    }
  }, []);

  function changeView(next: 'table' | 'board') {
    setView(next);
    setPage(1);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // storage unavailable
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => setPage(1), [search, filters, sort, cfFilters.appliedKey]);

  const params = useMemo(() => {
    const out: Record<string, string | string[]> = {
      page: String(view === 'board' ? 1 : page),
      limit: String(view === 'board' ? BOARD_SIZE : PAGE_SIZE),
      sortBy: sort.by,
      sortOrder: sort.order,
    };
    if (search) out.search = search;
    if (filters.statuses.length > 0) out.status = filters.statuses;
    if (filters.clientId) out.clientId = filters.clientId;
    if (filters.supervisorId) out.supervisorId = filters.supervisorId;
    if (filters.memberId) out.memberId = filters.memberId;
    if (filters.dateFrom) out.dateFrom = filters.dateFrom;
    if (filters.dateTo) out.dateTo = filters.dateTo;
    for (const [key, value] of new URLSearchParams(cfFilters.appendTo(new URLSearchParams())).entries()) out[key] = value;
    return out;
    // cfFilters.appliedKey captures the custom-field filter values
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, page, search, filters, sort, cfFilters.appliedKey]);

  const { projects, pagination, isLoading, error, mutate } = useProjects(params, !authLoading && canView);
  const activeFilterCount =
    filters.statuses.length + ['clientId', 'supervisorId', 'memberId', 'dateFrom', 'dateTo'].filter((key) => filters[key as keyof Filters]).length + cfFilters.activeCount;

  function toggleSort(by: SortField) {
    setSort((current) => (current.by === by ? { by, order: current.order === 'asc' ? 'desc' : 'asc' } : { by, order: 'asc' }));
  }

  async function moveProject(project: ProjectListItem, to: string, confirmed = false) {
    if (path) {
      if (!confirmed && findStep(path.workflow, to)?.isFinal && path.targets(project).includes(to)) {
        setClosing({ project, to });
        return;
      }
      const side = SIDE_STATES.find((state) => to === `side:${state}`);
      const label = side ? projectStatusLabel(locale, side) : (path.label(locale, to) ?? to);
      if (!path.targets(project).includes(to)) {
        toast.error(t('stepNotAllowed', { step: label }));
        return;
      }
      const result = await path.move(project, to);
      if (!result.ok) toast.error(apiMessageText(locale, result.message));
      else toast.success(t('moved', { number: project.number, status: label }));
      await mutate();
      return;
    }
    await moveStatus(project, to as ProjectStatusValue);
  }

  async function moveStatus(project: ProjectListItem, to: ProjectStatus) {
    if (!allowedProjectStatuses(project.status, user?.role).includes(to)) {
      toast.error(translate(locale, project.status === 'completed' ? 'projects.reopenAdminOnly' : 'projects.invalidTransition'));
      return;
    }
    const result = await sendBusinessRequest(`/api/projects/${project._id}/status`, 'POST', { to });
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      await mutate();
      return;
    }
    toast.success(t('moved', { number: project.number, status: projectStatusLabel(locale, to) }));
    await mutate();
  }

  if (authLoading) {
    return (
      <CrmShell title={termOr(translate(locale, 'projects.entityNamePlural'), 'project', { plural: true })}>
        <div className="space-y-4">
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      </CrmShell>
    );
  }
  if (!canView) return null;

  const filterPanel = (
    <FilterFields
      filters={filters}
      onChange={setFilters}
      clients={canViewClients ? clients.map((client) => ({ _id: client._id, fullName: client.fullName })) : null}
      users={users}
      path={path}
      step={cfFilters.filters[WORKFLOW_STEP_FILTER] ?? null}
      onStep={(step) => cfFilters.setParam(WORKFLOW_STEP_FILTER, step)}
    />
  );
  const hasFilters = activeFilterCount > 0 || Boolean(search);
  const dates = (project: ProjectListItem) =>
    project.startDate || project.endDate
      ? t('dateRange', { start: formatDay(locale, project.startDate) || t('notSet'), end: formatDay(locale, project.endDate) || t('notSet') })
      : t('notSet');

  return (
    <CrmShell title={termOr(translate(locale, 'projects.entityNamePlural'), 'project', { plural: true })}>
      <div className="flex flex-col gap-3 pb-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{termOr(translate(locale, 'projects.entityNamePlural'), 'project', { plural: true })}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canViewFinancials ? (
            <Button asChild variant="outline" className="h-10">
              <Link href="/profitability" data-testid="project-profitability-link">
                <TrendingUpIcon aria-hidden />
                {translate(locale, 'profitability.ui.link')}
              </Link>
            </Button>
          ) : null}
          {canCreate ? (
            <Button className="h-10" data-testid="project-create" onClick={() => { setFormDefaults(undefined); setFormOpen(true); }}>
              <PlusIcon aria-hidden />
              {termLabel(t('newProject'), 'project')}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-3 rounded-xl bg-card/60 p-3 sm:p-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full sm:max-w-md">
            <SearchIcon className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
            <Input
              className="h-10 pl-8"
              aria-label={t('searchPlaceholder')}
              placeholder={t('searchPlaceholder')}
              value={searchInput}
              maxLength={100}
              onChange={(event) => setSearchInput(event.target.value)}
              data-testid="project-search"
            />
          </div>
          <div className="flex gap-2">
            {isMobile ? (
              <Button type="button" variant="outline" className="h-10 flex-1" onClick={() => setFiltersOpen(true)} data-testid="project-filters-open">
                <FilterIcon className="size-4" aria-hidden />
                {t('filters')}
                {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </Button>
            ) : null}
            <div className="inline-flex flex-1 rounded-lg border bg-background p-1 md:flex-none" role="group" aria-label={t('viewMode')}>
              <Button type="button" size="sm" variant={view === 'table' ? 'default' : 'ghost'} aria-pressed={view === 'table'} className="flex-1 gap-1.5" onClick={() => changeView('table')} data-testid="project-view-table">
                <TableIcon className="size-3.5" aria-hidden />
                {t('viewTable')}
              </Button>
              <Button type="button" size="sm" variant={view === 'board' ? 'default' : 'ghost'} aria-pressed={view === 'board'} className="flex-1 gap-1.5" onClick={() => changeView('board')} data-testid="project-view-board">
                <Columns3Icon className="size-3.5" aria-hidden />
                {t('viewBoard')}
              </Button>
            </div>
          </div>
        </div>
        {isMobile ? null : filterPanel}
        <CustomFieldsFilterBar entity="project" api={cfFilters} hideStepFilter />
        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setFilters(EMPTY_FILTERS);
              setSearchInput('');
              cfFilters.clear();
            }}
          >
            <RotateCcwIcon className="size-3.5" aria-hidden />
            {t('clearFilters')}
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={error.message || t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && projects.length === 0 ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <EmptyState message={termLabel(hasFilters ? t('emptyFiltered') : t('empty'), 'project')} actionLabel={!hasFilters && canCreate ? termLabel(t('newProject'), 'project') : undefined} onAction={() => { setFormDefaults(undefined); setFormOpen(true); }} />
      ) : view === 'board' ? (
        <>
          <ProjectBoard projects={projects} role={user?.role} canEdit={canEdit} onMove={(project, to) => void moveProject(project, to)} />
          <AlertDialog open={closing !== null} onOpenChange={(open) => !open && setClosing(null)}>
            <AlertDialogContent data-testid="project-close-dialog">
              <AlertDialogHeader>
                <AlertDialogTitle>{translate(locale, 'workflow.ui.closeTitle')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {closing ? `${closing.project.number} · ${closing.project.name}. ` : ''}
                  {translate(locale, 'workflow.ui.closeDescription', { step: closing && path ? (path.label(locale, closing.to) ?? closing.to) : '' })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{translate(locale, 'workflow.ui.closeKeep')}</AlertDialogCancel>
                <AlertDialogAction
                  data-testid="project-close-confirm"
                  onClick={() => {
                    const target = closing;
                    setClosing(null);
                    if (target) void moveProject(target.project, target.to, true);
                  }}
                >
                  {translate(locale, 'workflow.ui.closeConfirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : (
        <>
          {isMobile ? (
            <ul className="space-y-3" data-testid="project-cards">
              {projects.map((project) => (
                <li key={project._id} data-testid={`project-row-${project.number}`}>
                  <Link href={`/projects/${project._id}`} className="block space-y-2 rounded-2xl border bg-card p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{project.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {project.number}
                          {project.client?.name ? ` · ${project.client.name}` : ''}
                        </p>
                      </div>
                      <ProjectStatusBadge status={project.status} step={project.workflowStep} />
                    </div>
                    <p className="text-xs text-muted-foreground">{[cityOf(project), dates(project)].filter((value) => value && value !== t('notSet')).join(' · ') || t('notSet')}</p>
                    {project.progressPercent != null ? <ProjectProgressBar percent={project.progressPercent} /> : null}
                    <div className="flex items-center justify-between gap-2">
                      <UserAvatarStack people={project.team ?? []} max={4} label={t('colTeam')} />
                      <MoneyOrHidden euros={project.budget?.contractExclTax} className="text-xs font-semibold" />
                    </div>
                    <CustomFieldCardValues columns={cfColumns} row={project} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHead field="number" sort={sort} onSort={toggleSort} label={t('colNumber')} />
                    <SortHead field="name" sort={sort} onSort={toggleSort} label={t('colName')} />
                    <TableHead>{t('colClient')}</TableHead>
                    <TableHead>{t('city')}</TableHead>
                    <TableHead>{t(path ? 'colStep' : 'colStatus')}</TableHead>
                    <TableHead>{t('colManager')}</TableHead>
                    <TableHead>{t('colTeam')}</TableHead>
                    <SortHead field="startDate" sort={sort} onSort={toggleSort} label={t('colDates')} />
                    {canViewFinancials ? <SortHead field="budget" sort={sort} onSort={toggleSort} label={t('colBudget')} className="text-right" /> : null}
                    <SortHead field="progress" sort={sort} onSort={toggleSort} label={t('colProgress')} />
                    <CustomFieldHeads columns={cfColumns} />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {projects.map((project) => (
                    <TableRow key={project._id} data-testid={`project-row-${project.number}`}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{project.number}</TableCell>
                      <TableCell className="min-w-44 max-w-64 whitespace-normal">
                        <Link href={`/projects/${project._id}`} className="line-clamp-2 font-semibold hover:text-primary" title={project.name}>
                          {project.name}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-48 truncate" title={project.client?.name ?? undefined}>{project.client?.name ?? t('notSet')}</TableCell>
                      <TableCell className="max-w-36 truncate">{cityOf(project) || t('notSet')}</TableCell>
                      <TableCell>
                        <ProjectStatusBadge status={project.status} step={project.workflowStep} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{project.supervisor?.name ?? t('notSet')}</TableCell>
                      <TableCell>
                        <UserAvatarStack people={project.team ?? []} max={4} label={t('colTeam')} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{dates(project)}</TableCell>
                      {canViewFinancials ? (
                        <TableCell className="text-right">
                          <MoneyOrHidden euros={project.budget?.contractExclTax} fallback={t('notSet')} />
                        </TableCell>
                      ) : null}
                      <TableCell className="min-w-28 text-xs text-muted-foreground">{project.progressPercent != null ? <ProjectProgressBar percent={project.progressPercent} /> : t('notSet')}</TableCell>
                      <CustomFieldCells columns={cfColumns} row={project} />
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {pagination ? (
            <div className="flex flex-col gap-3 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {t('page', { page: pagination.page, pages: Math.max(pagination.totalPages, 1) })} · {t('total', { count: pagination.total })}
              </p>
              <div className="flex w-full gap-2 sm:w-auto">
                <Button variant="outline" size="sm" className="flex-1 sm:flex-none" disabled={pagination.page <= 1} onClick={() => setPage((value) => value - 1)}>
                  {t('previous')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 sm:flex-none"
                  disabled={pagination.totalPages === 0 || pagination.page >= pagination.totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {t('next')}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {isMobile ? (
        <ResponsivePanel open={filtersOpen} onOpenChange={setFiltersOpen} title={t('filtersTitle')} testId="project-filters-panel" guard={false}>
          <div className="space-y-4 pt-2">
            {filterPanel}
            <Button type="button" className="w-full" onClick={() => setFiltersOpen(false)}>
              {t('applyFilters')}
            </Button>
          </div>
        </ResponsivePanel>
      ) : null}

      {formOpen ? (
        <ProjectForm
          open={formOpen}
          onOpenChange={setFormOpen}
          project={null}
          defaults={formDefaults}
          canViewFinancials={canViewFinancials}
          onSaved={async (project) => {
            await mutate();
            router.push(`/projects/${project._id}`);
          }}
        />
      ) : null}
    </CrmShell>
  );
}
