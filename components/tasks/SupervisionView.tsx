'use client';

import { useMemo, useState } from 'react';

import { DueDateBadge } from '@/components/business/DueDateBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTaskSupervision, type TaskListItem } from '@/hooks/useTasks';
import { translate } from '@/lib/i18n/messages';
import { supervisionPeriod } from '@/lib/tasks/groups';

type SupervisionUser = { userId: string; name: string; open: number; inProgress: number; blocked: number; overdue: number; dueToday: number; doneInPeriod: number };
const METRICS = ['open', 'inProgress', 'blocked', 'overdue', 'dueToday', 'doneInPeriod'] as const;

/** M03/F3: who is doing what (tasks:manage). Click a person to see their tasks; overdue list below. */
export function SupervisionView({ onSelectUser, onOpenTask }: { onSelectUser: (user: { id: string; name: string }) => void; onOpenTask: (id: string) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.supervision.${key}`, vars);
  const isMobile = useIsMobile();
  const [kind, setKind] = useState<'week' | 'month'>('week');
  const today = new Date().toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed once per day
  const period = useMemo(() => supervisionPeriod(kind), [kind, today]);
  const { supervision, isLoading, error, mutate } = useTaskSupervision(period);
  const users = ((supervision?.users ?? []) as SupervisionUser[]).filter((user) => METRICS.some((metric) => user[metric] > 0));
  const overdue = (supervision?.overdue ?? []) as TaskListItem[];
  const unassigned = Number(supervision?.unassignedOpen ?? 0);

  return (
    <div className="space-y-4" data-testid="task-supervision">
      <div className="inline-flex rounded-lg border bg-background p-1" role="group" aria-label={t('period')}>
        {(['week', 'month'] as const).map((value) => (
          <Button key={value} type="button" size="sm" variant={kind === value ? 'default' : 'ghost'} aria-pressed={kind === value} onClick={() => setKind(value)} data-testid={`supervision-period-${value}`}>
            {value === 'week' ? t('thisWeek') : t('thisMonth')}
          </Button>
        ))}
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={error.message} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {translate(locale, 'tasks.ui.retry')}
          </Button>
        </div>
      ) : isLoading && !supervision ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : users.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : isMobile ? (
        <ul className="space-y-2">
          {users.map((user) => (
            <li key={user.userId} data-testid={`supervision-user-${user.userId}`}>
              {/* The name is the button (its label contains the visible name); the stretched ::after makes the whole card clickable. */}
              <div className="relative space-y-2 rounded-2xl border bg-card p-3">
                <button
                  type="button"
                  className="block w-full text-left font-semibold after:absolute after:inset-0 after:rounded-2xl after:content-['']"
                  onClick={() => onSelectUser({ id: user.userId, name: user.name })}
                  aria-label={t('showTasks', { name: user.name })}
                >
                  {user.name}
                </button>
                <dl className="grid grid-cols-3 gap-2 text-xs">
                  {METRICS.map((metric) => (
                    <div key={metric} className={metric === 'overdue' && user.overdue > 0 ? 'text-red-700 dark:text-red-300' : ''}>
                      <dt className="text-muted-foreground">{t(metric)}</dt>
                      <dd className="text-base font-bold" data-testid={`supervision-${metric}-${user.userId}`}>
                        {user[metric]}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('user')}</TableHead>
                {METRICS.map((metric) => (
                  <TableHead key={metric} className="text-right">
                    {t(metric)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.userId} data-testid={`supervision-user-${user.userId}`}>
                  <TableCell>
                    <button type="button" className="font-medium hover:text-primary hover:underline" onClick={() => onSelectUser({ id: user.userId, name: user.name })} aria-label={t('showTasks', { name: user.name })}>
                      {user.name}
                    </button>
                  </TableCell>
                  {METRICS.map((metric) => (
                    <TableCell key={metric} className={`text-right tabular-nums ${metric === 'overdue' && user.overdue > 0 ? 'font-bold text-red-700 dark:text-red-300' : ''}`} data-testid={`supervision-${metric}-${user.userId}`}>
                      {user[metric]}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {unassigned > 0 ? <p className="text-sm text-muted-foreground">{t('unassignedOpen', { count: unassigned })}</p> : null}

      <section className="space-y-2" aria-labelledby="supervision-overdue">
        <h2 id="supervision-overdue" className="text-base font-semibold">
          {t('overdueList')}
        </h2>
        {overdue.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noOverdue')}</p>
        ) : (
          <ul className="divide-y rounded-xl border bg-card" data-testid="supervision-overdue-list">
            {overdue.map((task) => (
              <li key={task._id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <button type="button" className="min-w-0 truncate text-left font-medium hover:text-primary" onClick={() => onOpenTask(task._id)}>
                  {task.title}
                </button>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {task.assignee?.name ?? translate(locale, 'tasks.ui.unassigned')}
                  <DueDateBadge dueDate={task.dueDate} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
