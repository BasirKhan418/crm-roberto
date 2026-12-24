'use client';

import { useMemo, useState } from 'react';

import { Columns3Icon, FilterIcon, ListIcon, Loader2Icon, PlusIcon, RotateCcwIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { TaskBoard } from '@/components/tasks/TaskBoard';
import { TaskList } from '@/components/tasks/TaskList';
import { useTaskStatusLabel } from '@/components/tasks/TaskStatusBadge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useProjects } from '@/hooks/useProjects';
import { useTerm } from '@/hooks/useTerm';
import { useTaskAssignees, useTasks, type TaskListItem } from '@/hooks/useTasks';
import { isProjectLockedFor } from '@/lib/projects/status';
import { translate } from '@/lib/i18n/messages';
import { OPEN_TASK_STATUSES, TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from '@/lib/tasks/constants';
import { cn } from '@/lib/utils';

const LIST_LIMIT = 100;
const selectClass = 'h-11 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
type Filters = { statuses: TaskStatus[]; priorities: TaskPriority[]; projectId: string; dueAfter: string; dueBefore: string };
const DEFAULT_FILTERS: Filters = { statuses: [...OPEN_TASK_STATUSES], priorities: [], projectId: '', dueAfter: '', dueBefore: '' };

function Chips<T extends string>({ legend, values, selected, label, onChange, testId }: { legend: string; values: readonly T[]; selected: T[]; label: (value: T) => string; onChange: (next: T[]) => void; testId: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {values.map((value) => {
          const active = selected.includes(value);
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              data-testid={`${testId}-${value}`}
              onClick={() => onChange(active ? selected.filter((item) => item !== value) : [...selected, value])}
              className={cn('min-h-9 rounded-full border px-3 text-xs font-medium', active ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted')}
            >
              {label(value)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * M03/F3: creation (button + panel) + filters + grouped list or board of tasks. Used by /tasks (My / All) and by the project
 * Tasks tab (projectId). The panel creates a task assigned to the current user (or the person picked), in the
 * project given or picked: where projects are visible, a task added from /tasks needs a project (test report C9).
 * A task ticked in the list stays there, struck through, until the filters change, and the active filters are
 * always listed above the tasks.
 */
export function TaskWorkspace({
  assigneeId,
  projectId,
  userId,
  canEdit,
  canCreate,
  canViewProjects,
  canAssignOthers = false,
  createBlockedReason,
  onOpenTask,
  testScope = 'tasks',
}: {
  assigneeId?: string;
  projectId?: string;
  userId: string | undefined;
  canEdit: boolean;
  canCreate: boolean;
  canViewProjects: boolean;
  /** tasks:manage: quick add may assign someone else (others are refused with 403 by POST /api/tasks). */
  canAssignOthers?: boolean;
  /** Why nothing can be added here (closed or cancelled project), shown where the button would be. */
  createBlockedReason?: string;
  onOpenTask: (id: string) => void;
  testScope?: string;
}) {
  const { locale } = useLocale();
  const statusText = useTaskStatusLabel();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const [view, setView] = useState<'list' | 'board'>('list');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [quickProjectId, setQuickProjectId] = useState('');
  const [quickAssigneeId, setQuickAssigneeId] = useState('');
  const [quickDueDate, setQuickDueDate] = useState('');
  // Tasks ticked done here: kept on screen (struck through) even when the status filter hides done tasks.
  const [kept, setKept] = useState<Record<string, TaskListItem>>({});
  const { projects, isLoading: projectsLoading } = useProjects({ limit: 100, sortBy: 'name', sortOrder: 'asc' }, canViewProjects && !projectId);
  const assignees = useTaskAssignees(canCreate && canAssignOthers);
  // Client list 23 Dec 2026 §3: « Nouvel ordre de travail » in the company's own words.
  const { termLabel } = useTerm();
  const newLabel = termLabel(t('newTask'), 'task');
  const openCreate = () => setCreateOpen(true);
  // Nothing can be added to a cancelled or closed project (server rule).
  const openProjects = projects.filter((project) => !isProjectLockedFor(project.status));
  const needsProject = !projectId && canViewProjects;
  const quickProject = quickProjectId || (needsProject && openProjects.some((project) => project._id === filters.projectId) ? filters.projectId : '');

  const params = useMemo(() => {
    const out: Record<string, string | string[]> = { limit: String(LIST_LIMIT), sortBy: 'dueDate', sortOrder: 'asc' };
    if (assigneeId) out.assigneeId = assigneeId;
    if (projectId) out.projectId = projectId;
    else if (filters.projectId) out.projectId = filters.projectId;
    // The board shows every status; the list follows the status filter.
    if (view === 'list' && filters.statuses.length > 0) out.status = filters.statuses;
    if (filters.priorities.length > 0) out.priority = filters.priorities;
    if (filters.dueAfter) out.dueAfter = filters.dueAfter;
    if (filters.dueBefore) out.dueBefore = `${filters.dueBefore}T23:59:59.999Z`;
    return out;
  }, [assigneeId, projectId, filters, view]);
  const { tasks, pagination, isLoading, error, mutate } = useTasks(params);
  const filtered = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
  const listTasks = useMemo(() => {
    const ids = new Set(tasks.map((task) => task._id));
    const extra = Object.values(kept).filter((task) => !ids.has(task._id));
    return extra.length > 0 ? [...tasks, ...extra] : tasks;
  }, [tasks, kept]);
  const shownTasks = view === 'list' ? listTasks : tasks;

  function updateFilters(next: Filters) {
    setFilters(next);
    setKept({});
  }

  function onToggled(task: TaskListItem, to: TaskStatus) {
    setKept((current) => {
      const next = { ...current };
      if (to === 'done') next[task._id] = { ...task, status: 'done' };
      else delete next[task._id];
      return next;
    });
  }

  const dayLabel = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB');
  const activeFilters: Array<{ key: string; label: string; remove: () => void }> = [
    ...(view === 'list'
      ? filters.statuses.map((status) => ({
          key: `status-${status}`,
          label: statusText(status),
          remove: () => updateFilters({ ...filters, statuses: filters.statuses.filter((item) => item !== status) }),
        }))
      : []),
    ...filters.priorities.map((priority) => ({
      key: `priority-${priority}`,
      label: translate(locale, `tasks.priorities.${priority}`),
      remove: () => updateFilters({ ...filters, priorities: filters.priorities.filter((item) => item !== priority) }),
    })),
    ...(!projectId && filters.projectId
      ? [
          {
            key: 'project',
            label: (() => {
              const project = projects.find((item) => item._id === filters.projectId);
              return project ? `${project.number} · ${project.name}` : t('project');
            })(),
            remove: () => updateFilters({ ...filters, projectId: '' }),
          },
        ]
      : []),
    ...(filters.dueAfter ? [{ key: 'due-after', label: `${t('dueFrom')} ${dayLabel(filters.dueAfter)}`, remove: () => updateFilters({ ...filters, dueAfter: '' }) }] : []),
    ...(filters.dueBefore ? [{ key: 'due-before', label: `${t('dueTo')} ${dayLabel(filters.dueBefore)}`, remove: () => updateFilters({ ...filters, dueBefore: '' }) }] : []),
  ];
  const doneHidden = view === 'list' && filters.statuses.length > 0 && !filters.statuses.includes('done');

  async function quickAdd() {
    const value = title.trim();
    if (!value || adding) return;
    if (needsProject && !quickProject) {
      toast.error(t('quickAddProjectRequired'));
      return;
    }
    setAdding(true);
    const body: Record<string, unknown> = { title: value, assigneeId: quickAssigneeId || userId || null };
    if (projectId) body.projectId = projectId;
    else if (quickProject) body.projectId = quickProject;
    if (quickDueDate) body.dueDate = quickDueDate;
    const result = await sendBusinessRequest('/api/tasks', 'POST', body);
    setAdding(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setTitle('');
    setQuickDueDate('');
    setCreateOpen(false);
    toast.success(t('created'));
    await mutate();
  }

  async function move(task: TaskListItem, to: TaskStatus) {
    const result = await sendBusinessRequest(`/api/tasks/${task._id}/status`, 'POST', { to });
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('moved', { title: task.title, status: statusText(to) }));
    await mutate();
  }

  const filterFields = (
    <div className="space-y-3">
      {view === 'list' ? (
        <Chips legend={t('status')} values={TASK_STATUSES} selected={filters.statuses} label={(value) => statusText(value)} onChange={(statuses) => updateFilters({ ...filters, statuses })} testId={`${testScope}-filter-status`} />
      ) : null}
      <Chips legend={t('priority')} values={TASK_PRIORITIES} selected={filters.priorities} label={(value) => translate(locale, `tasks.priorities.${value}`)} onChange={(priorities) => updateFilters({ ...filters, priorities })} testId={`${testScope}-filter-priority`} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {!projectId && canViewProjects ? (
          <div className="space-y-1">
            <Label htmlFor={`${testScope}-filter-project`} className="text-xs">{t('project')}</Label>
            <select id={`${testScope}-filter-project`} className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={filters.projectId} onChange={(event) => updateFilters({ ...filters, projectId: event.target.value })}>
              <option value="">{t('allProjects')}</option>
              {projects.map((project) => (
                <option key={project._id} value={project._id}>
                  {project.number} · {project.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor={`${testScope}-filter-due-after`} className="text-xs">{t('dueFrom')}</Label>
          <Input id={`${testScope}-filter-due-after`} type="date" value={filters.dueAfter} onChange={(event) => updateFilters({ ...filters, dueAfter: event.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${testScope}-filter-due-before`} className="text-xs">{t('dueTo')}</Label>
          <Input id={`${testScope}-filter-due-before`} type="date" value={filters.dueBefore} onChange={(event) => updateFilters({ ...filters, dueBefore: event.target.value })} />
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {canCreate ? (
        <div className="flex justify-end">
          <Button type="button" className="min-h-11 w-full gap-1.5 sm:w-auto" onClick={openCreate} data-testid="task-new">
            <PlusIcon className="size-4" aria-hidden />
            {newLabel}
          </Button>
        </div>
      ) : createBlockedReason ? (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground" data-testid="task-create-blocked">
          {createBlockedReason}
        </p>
      ) : null}

      <div className="space-y-3 rounded-xl bg-card/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border bg-background p-1" role="group" aria-label={t('viewMode')}>
            <Button type="button" size="sm" variant={view === 'list' ? 'default' : 'ghost'} aria-pressed={view === 'list'} className="gap-1.5" onClick={() => setView('list')} data-testid={`${testScope}-view-list`}>
              <ListIcon className="size-3.5" aria-hidden />
              {t('viewList')}
            </Button>
            <Button type="button" size="sm" variant={view === 'board' ? 'default' : 'ghost'} aria-pressed={view === 'board'} className="gap-1.5" onClick={() => setView('board')} data-testid={`${testScope}-view-board`}>
              <Columns3Icon className="size-3.5" aria-hidden />
              {t('viewBoard')}
            </Button>
          </div>
          <div className="flex gap-2">
            {filtered ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => updateFilters(DEFAULT_FILTERS)}>
                <RotateCcwIcon className="size-3.5" aria-hidden />
                {t('clearFilters')}
              </Button>
            ) : null}
            {isMobile ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setFiltersOpen(true)} data-testid={`${testScope}-filters-open`}>
                <FilterIcon className="size-3.5" aria-hidden />
                {t('filters')}
                {activeFilters.length > 0 ? <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{activeFilters.length}</span> : null}
              </Button>
            ) : null}
          </div>
        </div>
        {isMobile ? null : filterFields}
        {activeFilters.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t pt-2.5 text-xs" data-testid={`${testScope}-active-filters`}>
            <span className="font-medium text-muted-foreground">{t('activeFilters')}</span>
            {activeFilters.map((filter) => (
              <span key={filter.key} className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 py-0.5 pl-2.5 pr-1 font-medium text-foreground" data-testid={`${testScope}-active-filter-${filter.key}`}>
                {filter.label}
                <button type="button" className="inline-flex size-6 items-center justify-center rounded-full hover:bg-primary/20" aria-label={t('removeFilter', { label: filter.label })} onClick={filter.remove}>
                  <XIcon className="size-3" aria-hidden />
                </button>
              </span>
            ))}
            {doneHidden ? (
              <span className="basis-full text-muted-foreground sm:basis-auto" data-testid={`${testScope}-done-hidden`}>
                {t('doneHidden')}{' '}
                <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => updateFilters({ ...filters, statuses: [...filters.statuses, 'done'] })}>
                  {t('showDone')}
                </button>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={error.message} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && shownTasks.length === 0 ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : shownTasks.length === 0 ? (
        <EmptyState message={filtered ? t('emptyFiltered') : t('empty')} {...(canCreate ? { actionLabel: newLabel, onAction: openCreate } : {})} />
      ) : view === 'board' ? (
        <TaskBoard tasks={tasks} canEdit={canEdit} onOpen={onOpenTask} onMove={(task, to) => void move(task, to)} />
      ) : (
        <TaskList tasks={listTasks} canEdit={canEdit} showProject={!projectId} onOpen={onOpenTask} onChanged={mutate} onToggled={onToggled} />
      )}
      {pagination && pagination.total > tasks.length ? <p className="text-xs text-muted-foreground">{t('moreTasks', { shown: tasks.length, total: pagination.total })}</p> : null}

      <ResponsivePanel open={createOpen} onOpenChange={setCreateOpen} title={newLabel} testId="task-create-panel" initialFocusSelector="[data-testid='task-quick-add']">
        <form
          className="space-y-4 pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void quickAdd();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`${testScope}-quick-add`}>{t('createTitle')}</Label>
            <Input id={`${testScope}-quick-add`} data-testid="task-quick-add" className="min-h-11" value={title} maxLength={200} required placeholder={t('createPlaceholder')} onChange={(event) => setTitle(event.target.value)} disabled={adding} />
          </div>
          {needsProject ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${testScope}-quick-add-project`}>{t('project')}</Label>
              <select
                id={`${testScope}-quick-add-project`}
                data-testid="task-quick-add-project"
                className={cn(selectClass, !quickProject && 'text-muted-foreground')}
                value={quickProject}
                required
                aria-required="true"
                onChange={(event) => setQuickProjectId(event.target.value)}
                disabled={adding}
              >
                <option value="">{t('quickAddChooseProject')}</option>
                {openProjects.map((project) => (
                  <option key={project._id} value={project._id}>
                    {project.number} · {project.name}
                  </option>
                ))}
              </select>
              {!quickProject ? (
                <p className="text-xs text-muted-foreground" data-testid="task-quick-add-hint">
                  {!projectsLoading && openProjects.length === 0 ? t('quickAddNoProject') : t('quickAddProjectHint')}
                </p>
              ) : null}
            </div>
          ) : null}
          {assignees && assignees.length > 1 ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${testScope}-quick-add-assignee`}>{t('assignee')}</Label>
              <select id={`${testScope}-quick-add-assignee`} data-testid="task-quick-add-assignee" className={selectClass} value={quickAssigneeId || userId || ''} onChange={(event) => setQuickAssigneeId(event.target.value)} disabled={adding}>
                {assignees.map((person) => (
                  <option key={person._id} value={person._id}>
                    {person._id === userId ? t('quickAddMe', { name: person.name }) : person.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`${testScope}-quick-add-due`}>{t('quickAddDue')}</Label>
            <Input id={`${testScope}-quick-add-due`} data-testid="task-quick-add-due" type="date" className="min-h-11" value={quickDueDate} onChange={(event) => setQuickDueDate(event.target.value)} disabled={adding} />
          </div>
          <Button type="submit" className="min-h-11 w-full gap-1.5" disabled={adding || !title.trim() || (needsProject && !quickProject)} data-testid="task-quick-add-submit">
            {adding ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PlusIcon className="size-4" aria-hidden />}
            {t('createSubmit')}
          </Button>
        </form>
      </ResponsivePanel>

      {isMobile ? (
        <ResponsivePanel open={filtersOpen} onOpenChange={setFiltersOpen} title={t('filtersTitle')} guard={false}>
          <div className="space-y-4 pt-2">
            {filterFields}
            <Button type="button" className="w-full" onClick={() => setFiltersOpen(false)}>
              {t('applyFilters')}
            </Button>
          </div>
        </ResponsivePanel>
      ) : null}
    </div>
  );
}
