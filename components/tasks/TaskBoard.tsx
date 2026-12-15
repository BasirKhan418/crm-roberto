'use client';

import { DueDateBadge } from '@/components/business/DueDateBadge';
import { PriorityBadge } from '@/components/business/PriorityBadge';
import { StatusBoard } from '@/components/business/StatusBoard';
import { TASK_STATUS_STYLES, useTaskStatusLabel } from '@/components/tasks/TaskStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import type { TaskListItem } from '@/hooks/useTasks';
import { translate } from '@/lib/i18n/messages';
import { TASK_STATUSES, type TaskStatus } from '@/lib/tasks/constants';

/** M03/F3: tasks by status (any status can follow any other, the server refuses the same status). */
export function TaskBoard({
  tasks,
  canEdit,
  onOpen,
  onMove,
}: {
  tasks: TaskListItem[];
  canEdit: boolean;
  onOpen: (id: string) => void;
  onMove: (task: TaskListItem, to: TaskStatus) => void;
}) {
  const { locale } = useLocale();
  const statusText = useTaskStatusLabel();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.${key}`, vars);
  return (
    <StatusBoard
      items={tasks}
      statuses={TASK_STATUSES}
      statusLabel={(status) => statusText(status as TaskStatus)}
      statusTone={(status) => TASK_STATUS_STYLES[status as TaskStatus]}
      itemLabel={(task) => task.title}
      itemKey={(task) => task._id}
      allowedTargets={(task) => TASK_STATUSES.filter((status) => status !== task.status)}
      canEdit={canEdit}
      testId="task"
      texts={{
        board: t('board'),
        hint: t('boardHint'),
        moveTo: t('moveTo'),
        emptyColumn: t('emptyColumn'),
        columnLabel: (status, count) => t('columnLabel', { status, count }),
      }}
      onMove={(task, to) => onMove(task, to as TaskStatus)}
      renderCard={(task) => (
        <>
          <button type="button" className="block max-w-full truncate text-left text-sm font-semibold hover:text-primary" onClick={() => onOpen(task._id)}>
            {task.title}
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            <PriorityBadge priority={task.priority} />
            <DueDateBadge dueDate={task.dueDate} done={task.status === 'done' || task.status === 'cancelled'} />
          </div>
          {task.assignee ? <p className="truncate text-xs text-muted-foreground">{task.assignee.name}</p> : null}
        </>
      )}
    />
  );
}
