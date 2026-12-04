'use client';

import { useMemo, useState } from 'react';

import { Columns3Icon, FilterIcon, ListIcon, Loader2Icon, PlusIcon, RotateCcwIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { TaskBoard } from '@/components/tasks/TaskBoard';
import { TaskList } from '@/components/tasks/TaskList';
import { taskStatusLabel } from '@/components/tasks/TaskStatusBadge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useProjects } from '@/hooks/useProjects';
import { useTasks, type TaskListItem } from '@/hooks/useTasks';
import { translate } from '@/lib/i18n/messages';
import { OPEN_TASK_STATUSES, TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from '@/lib/tasks/constants';
import { cn } from '@/lib/utils';

const LIST_LIMIT = 100;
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
 * M03/F3: quick add + filters + grouped list or board of tasks. Used by /tasks (My / All) and by the project
 * Tasks tab (projectId). Quick add creates a task assigned to the current user (in the project when given).
 */
export function TaskWorkspace({
  assigneeId,
  projectId,
  userId,
  canEdit,
  canCreate,
  canViewProjects,
  onOpenTask,
  testScope = 'tasks',
}: {
  assigneeId?: string;
  projectId?: string;
  userId: string | undefined;
  canEdit: boolean;
  canCreate: boolean;
  canViewProjects: boolean;
  onOpenTask: (id: string) => void;
  testScope?: string;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const [view, setView] = useState<'list' | 'board'>('list');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const { projects } = useProjects({ limit: 100, sortBy: 'name', sortOrder: 'asc' }, canViewProjects && !projectId);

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

  async function quickAdd() {
    const value = title.trim();
    if (!value || adding) return;
    setAdding(true);
    const body: Record<string, unknown> = { title: value, assigneeId: userId ?? null };
    if (projectId) body.projectId = projectId;
    const result = await sendBusinessRequest('/api/tasks', 'POST', body);
    setAdding(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setTitle('');
    toast.success(t('created'));
    await mutate();
  }

  async function move(task: TaskListItem, to: TaskStatus) {
    const result = await sendBusinessRequest(`/api/tasks/${task._id}/status`, 'POST', { to });
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('moved', { title: task.title, status: taskStatusLabel(locale, to) }));
    await mutate();
  }

  const filterFields = (
    <div className="space-y-3">
      {view === 'list' ? (
        <Chips legend={t('status')} values={TASK_STATUSES} selected={filters.statuses} label={(value) => taskStatusLabel(locale, value)} onChange={(statuses) => setFilters({ ...filters, statuses })} testId={`${testScope}-filter-status`} />
      ) : null}
      <Chips legend={t('priority')} values={TASK_PRIORITIES} selected={filters.priorities} label={(value) => translate(locale, `tasks.priorities.${value}`)} onChange={(priorities) => setFilters({ ...filters, priorities })} testId={`${testScope}-filter-priority`} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {!projectId && canViewProjects ? (
          <div className="space-y-1">
            <Label htmlFor={`${testScope}-filter-project`} className="text-xs">{t('project')}</Label>
            <select id={`${testScope}-filter-project`} className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={filters.projectId} onChange={(event) => setFilters({ ...filters, projectId: event.target.value })}>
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
          <Input id={`${testScope}-filter-due-after`} type="date" value={filters.dueAfter} onChange={(event) => setFilters({ ...filters, dueAfter: event.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${testScope}-filter-due-before`} className="text-xs">{t('dueTo')}</Label>
          <Input id={`${testScope}-filter-due-before`} type="date" value={filters.dueBefore} onChange={(event) => setFilters({ ...filters, dueBefore: event.target.value })} />
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {canCreate ? (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void quickAdd();
          }}
        >
          <Label htmlFor={`${testScope}-quick-add`} className="sr-only">
            {t('quickAddLabel')}
          </Label>
          <Input id={`${testScope}-quick-add`} data-testid="task-quick-add" className="h-10" value={title} maxLength={200} placeholder={t('quickAddPlaceholder')} onChange={(event) => setTitle(event.target.value)} disabled={adding} />
          <Button type="submit" className="h-10" disabled={adding || !title.trim()} aria-label={t('quickAddLabel')} data-testid="task-quick-add-submit">
            {adding ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PlusIcon className="size-4" aria-hidden />}
          </Button>
        </form>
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
              <Button type="button" variant="ghost" size="sm" onClick={() => setFilters(DEFAULT_FILTERS)}>
                <RotateCcwIcon className="size-3.5" aria-hidden />
                {t('clearFilters')}
              </Button>
            ) : null}
            {isMobile ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setFiltersOpen(true)} data-testid={`${testScope}-filters-open`}>
                <FilterIcon className="size-3.5" aria-hidden />
                {t('filters')}
              </Button>
            ) : null}
          </div>
        </div>
        {isMobile ? null : filterFields}
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={error.message} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && tasks.length === 0 ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : tasks.length === 0 ? (
        <EmptyState message={filtered ? t('emptyFiltered') : t('empty')} />
      ) : view === 'board' ? (
        <TaskBoard tasks={tasks} canEdit={canEdit} onOpen={onOpenTask} onMove={(task, to) => void move(task, to)} />
      ) : (
        <TaskList tasks={tasks} canEdit={canEdit} showProject={!projectId} onOpen={onOpenTask} onChanged={mutate} />
      )}
      {pagination && pagination.total > tasks.length ? <p className="text-xs text-muted-foreground">{t('moreTasks', { shown: tasks.length, total: pagination.total })}</p> : null}

      {isMobile ? (
        <ResponsivePanel open={filtersOpen} onOpenChange={setFiltersOpen} title={t('filtersTitle')}>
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
