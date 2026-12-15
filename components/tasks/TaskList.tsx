'use client';

import Link from 'next/link';
import { useState } from 'react';

import { toast } from 'sonner';

import { DueDateBadge } from '@/components/business/DueDateBadge';
import { PriorityBadge } from '@/components/business/PriorityBadge';
import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import { useLocale } from '@/components/providers/locale-provider';
import { Checkbox } from '@/components/ui/checkbox';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { TaskListItem } from '@/hooks/useTasks';
import { translate } from '@/lib/i18n/messages';
import { TASK_GROUPS, taskGroup, type TaskGroup } from '@/lib/tasks/groups';
import { cn } from '@/lib/utils';

const GROUP_TONE: Partial<Record<TaskGroup, string>> = { overdue: 'text-red-700 dark:text-red-300' };

function TaskRow({
  task,
  canEdit,
  showProject,
  onOpen,
  onChanged,
  onToggled,
}: {
  task: TaskListItem;
  canEdit: boolean;
  showProject: boolean;
  onOpen: (id: string) => void;
  onChanged: () => Promise<unknown>;
  onToggled?: (task: TaskListItem, to: TaskListItem['status']) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.${key}`, vars);
  // Optimistic completion (M03 §6 F3): shown at once, reverted if the server refuses.
  const [optimistic, setOptimistic] = useState<TaskListItem['status'] | null>(null);
  const status = optimistic ?? task.status;
  const done = status === 'done';

  async function toggle(next: boolean) {
    const to = next ? 'done' : 'todo';
    setOptimistic(to);
    const result = await sendBusinessRequest(`/api/tasks/${task._id}/status`, 'POST', { to });
    if (!result.ok) {
      setOptimistic(null);
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    // A ticked task stays in the list, struck through, even when the status filter hides done tasks, and the
    // message offers to undo it ("Done · Undo"), so it is never lost from sight.
    if (next) {
      onToggled?.(task, to);
      toast.success(t('completed'), {
        action: { label: t('undo'), onClick: () => void toggle(false) },
      });
      await onChanged();
    } else {
      toast.success(t('reopened'));
      // Reloaded first, so a reopened task does not blink out of the list before the server list has it again.
      await onChanged();
      onToggled?.(task, to);
    }
    setOptimistic(null);
  }

  return (
    <li className="flex items-start gap-3 px-3 py-2.5" data-testid={`task-row-${task._id}`}>
      <Checkbox
        className="mt-1 size-5"
        checked={done}
        disabled={!canEdit || status === 'cancelled'}
        onCheckedChange={(next) => void toggle(next === true)}
        aria-label={done ? t('reopen', { title: task.title }) : t('complete', { title: task.title })}
        data-testid={`task-complete-${task._id}`}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <button
          type="button"
          className={cn('block max-w-full truncate text-left text-sm font-medium hover:text-primary', done && 'text-muted-foreground line-through')}
          onClick={() => onOpen(task._id)}
          aria-label={t('open', { title: task.title })}
          data-testid={`task-open-${task._id}`}
        >
          {task.title}
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <PriorityBadge priority={task.priority} />
          <DueDateBadge dueDate={task.dueDate} done={done || status === 'cancelled'} />
          {showProject && task.project ? (
            // Test report v3 I13: the chip shows the name (the number only when there is no name), wider, with the
            // number and full name as tooltip.
            <Link
              href={`/projects/${task.project._id}`}
              title={`${task.project.number} · ${task.project.name}`}
              className="inline-block max-w-64 truncate rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {task.project.name || task.project.number}
            </Link>
          ) : null}
        </div>
      </div>
      {task.assignee ? (
        <UserAvatarStack people={[task.assignee]} max={1} label={t('assignee')} />
      ) : (
        <span className="shrink-0 text-[11px] text-muted-foreground">{t('unassigned')}</span>
      )}
    </li>
  );
}

/** M03/F3: tasks grouped by due date (Overdue, Today, This week, Later, No date, Closed), quick complete. */
export function TaskList({
  tasks,
  canEdit,
  showProject = true,
  onOpen,
  onChanged,
  onToggled,
}: {
  tasks: TaskListItem[];
  canEdit: boolean;
  showProject?: boolean;
  onOpen: (id: string) => void;
  onChanged: () => Promise<unknown>;
  onToggled?: (task: TaskListItem, to: TaskListItem['status']) => void;
}) {
  const { locale } = useLocale();
  const now = new Date();
  const groups = new Map<TaskGroup, TaskListItem[]>();
  for (const task of tasks) {
    const group = taskGroup(task, now);
    groups.set(group, [...(groups.get(group) ?? []), task]);
  }
  return (
    <div className="space-y-4" data-testid="task-list">
      {TASK_GROUPS.filter((group) => groups.has(group)).map((group) => (
        <section key={group} aria-labelledby={`task-group-${group}`} data-testid={`task-group-${group}`}>
          <h3 id={`task-group-${group}`} className={cn('mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground', GROUP_TONE[group])}>
            {translate(locale, `tasks.ui.groups.${group}`)} <span className="font-normal">({groups.get(group)!.length})</span>
          </h3>
          <ul className="divide-y rounded-xl border bg-card">
            {groups.get(group)!.map((task) => (
              <TaskRow key={task._id} task={task} canEdit={canEdit} showProject={showProject} onOpen={onOpen} onChanged={onChanged} onToggled={onToggled} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
