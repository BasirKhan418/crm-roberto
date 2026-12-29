'use client';

import { useState } from 'react';

import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';
import { useSWRConfig } from 'swr';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useTasks } from '@/hooks/useTasks';
import { useTimeEntries, type TimeEntryItem } from '@/hooks/useTimeEntries';
import { formatDay } from '@/lib/business-center/format';
import { addDays, businessToday } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import { buildDayCells, formatHoursInput, parseHoursInput, planWeekSave, stepHours, weekDays, type CellOperation, type DayCell } from '@/lib/time-entries/week';

type UserOption = { _id: string; name: string };

type Props = {
  projectId: string;
  /** projects:edit: may record time (technicians only view, M03-D41). */
  canLog: boolean;
  /** projects:manage: sees and filters everyone's entries. */
  canManage: boolean;
  users: UserOption[] | null;
  /** Client report 17 Dec 2026 (I4): why time cannot be recorded (cancelled project) instead of the role message. */
  readOnlyReason?: string | null;
};

const ALL = '__all__';
const LIST_LIMIT = 20;

/** Revalidates every time-entry list and the project's profitability after a write. */
function useRefreshTime(projectId: string) {
  const { mutate } = useSWRConfig();
  return () =>
    mutate((key) => typeof key === 'string' && (key.startsWith('/api/time-entries') || key.startsWith(`/api/projects/${projectId}/profitability`) || key.startsWith('/api/profitability')));
}

function weekdayLabel(day: string, locale: 'en' | 'fr') {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00.000Z`));
}

function hoursText(value: number, locale: 'en' | 'fr') {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }).format(value);
}

/** M03/F6: project Time tab (weekly grid of my hours, all entries, totals per person). */
export function ProjectTimeTab({ projectId, canLog, canManage, users, readOnlyReason = null }: Props) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `time.ui.${key}`, vars);
  const today = businessToday();
  const [anchor, setAnchor] = useState(today);
  const days = weekDays(anchor);

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4" aria-labelledby="time-week-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="time-week-title" className="font-heading text-lg font-semibold">
              {t('myWeek')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('weekOf', { date: formatDay(locale, days[0]) })}</p>
          </div>
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" className="size-11 md:size-9" aria-label={t('previousWeek')} onClick={() => setAnchor(addDays(days[0], -7))} data-testid="time-prev-week">
              <ChevronLeftIcon aria-hidden />
            </Button>
            <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setAnchor(today)} data-testid="time-this-week">
              {t('thisWeek')}
            </Button>
            <Button type="button" variant="outline" size="icon" className="size-11 md:size-9" aria-label={t('nextWeek')} onClick={() => setAnchor(addDays(days[0], 7))} data-testid="time-next-week">
              <ChevronRightIcon aria-hidden />
            </Button>
          </div>
        </div>
        <WeekGrid key={days[0]} projectId={projectId} days={days} today={today} canLog={canLog} readOnlyReason={readOnlyReason} />
      </section>

      <EntriesSection projectId={projectId} canLog={canLog} canManage={canManage} users={users} />
    </div>
  );
}

function WeekGrid({ projectId, days, today, canLog, readOnlyReason = null }: { projectId: string; days: string[]; today: string; canLog: boolean; readOnlyReason?: string | null }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `time.ui.${key}`, vars);
  const refresh = useRefreshTime(projectId);
  const { entries, isLoading, error, mutate } = useTimeEntries({ projectId, userId: 'me', from: days[0], to: days[6], limit: 100 });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  // Garage report 18 Dec 2026 (FG4): the hours can be attached to one task of the file (workshop task).
  const { tasks } = useTasks({ projectId, limit: 100 }, canLog);
  const [taskId, setTaskId] = useState('');

  const cells = buildDayCells(days, entries, today);
  const weekTotal = cells.reduce((sum, cell) => sum + cell.hours, 0);

  if (error) {
    return (
      <div className="space-y-2">
        <ErrorMessage message={error.message} />
        <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (isLoading && entries.length === 0) return <Skeleton className="h-28 w-full rounded-xl" />;

  const valueOf = (cell: DayCell) => drafts[cell.day] ?? formatHoursInput(cell.hours, locale);
  const editable = (cell: DayCell) => canLog && cell.mode !== 'locked';

  function setValue(day: string, value: string) {
    setDrafts((current) => ({ ...current, [day]: value }));
  }

  async function save() {
    const values: Record<string, number> = {};
    for (const [day, raw] of Object.entries(drafts)) {
      const parsed = parseHoursInput(raw);
      if (parsed === null) {
        toast.error(t('invalidCell'));
        return;
      }
      values[day] = parsed;
    }
    const operations = planWeekSave(cells, values);
    if (operations.length === 0) {
      toast.message(t('nothingChanged'));
      return;
    }
    setSaving(true);
    const noteValue = note.trim() || undefined;
    const failures: string[] = [];
    for (const operation of operations) {
      const result = await run(operation, noteValue);
      if (!result.ok) failures.push(apiMessageText(locale, result.message));
    }
    setSaving(false);
    await refresh();
    if (failures.length > 0) {
      toast.error(failures[0]);
      return;
    }
    setDrafts({});
    setNote('');
    toast.success(t('saved'));
  }

  function run(operation: CellOperation, noteValue: string | undefined) {
    const task = taskId ? { taskId } : {};
    if (operation.kind === 'create') return sendBusinessRequest('/api/time-entries', 'POST', { projectId, date: operation.day, hours: operation.hours, note: noteValue, ...task });
    if (operation.kind === 'update') return sendBusinessRequest(`/api/time-entries/${operation.entryId}`, 'PATCH', { hours: operation.hours, ...(noteValue ? { note: noteValue } : {}), ...task });
    return sendBusinessRequest(`/api/time-entries/${operation.entryId}`, 'DELETE');
  }

  return (
    <div className="space-y-3">
      {!canLog ? <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{readOnlyReason ?? t('readOnly')}</p> : null}
      <div className="grid gap-2 md:grid-cols-7">
        {cells.map((cell) => {
          const value = valueOf(cell);
          const invalid = cell.day in drafts && parseHoursInput(drafts[cell.day]) === null;
          const label = weekdayLabel(cell.day, locale);
          const inputId = `time-cell-input-${cell.day}`;
          const hintId = `${inputId}-hint`;
          const clocked = entries.some((entry) => entry.date === cell.day && entry.fromShift);
          const hint = cell.mode === 'locked' && canLog ? (cell.day > addDays(today, 1) ? t('futureLocked') : clocked ? translate(locale, 'time.fromShift') : t('lockedCell')) : null;
          return (
            <div
              key={cell.day}
              className={`flex items-center gap-2 rounded-lg border p-2 md:flex-col md:items-stretch ${cell.day === today ? 'border-primary/60 bg-primary/5' : ''}`}
            >
              <Label htmlFor={inputId} className="min-w-24 text-sm font-medium md:min-w-0 md:text-xs">
                {label}
              </Label>
              <div className="ml-auto flex items-center gap-1 md:ml-0">
                {editable(cell) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 md:hidden"
                    aria-label={t('decrease', { day: label })}
                    onClick={() => setValue(cell.day, formatHoursInput(stepHours(parseHoursInput(value) ?? cell.hours, -0.25), locale))}
                  >
                    <MinusIcon aria-hidden />
                  </Button>
                ) : null}
                <Input
                  id={inputId}
                  inputMode="decimal"
                  autoComplete="off"
                  className="h-11 w-20 text-center md:h-9 md:w-full"
                  value={value}
                  placeholder="0"
                  disabled={!editable(cell) || saving}
                  aria-invalid={invalid || undefined}
                  aria-describedby={hint ? hintId : undefined}
                  title={hint ?? undefined}
                  onChange={(event) => setValue(cell.day, event.target.value)}
                  data-testid={`time-cell-${cell.day}`}
                />
                {editable(cell) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 md:hidden"
                    aria-label={t('increase', { day: label })}
                    onClick={() => setValue(cell.day, formatHoursInput(stepHours(parseHoursInput(value) ?? cell.hours, 0.25), locale))}
                  >
                    <PlusIcon aria-hidden />
                  </Button>
                ) : null}
              </div>
              {hint ? (
                <span id={hintId} className="sr-only">
                  {hint}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {Object.keys(drafts).some((day) => parseHoursInput(drafts[day]) === null) ? (
        <p className="text-sm text-destructive" role="alert">
          {t('invalidCell')}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <p className="text-sm font-medium" data-testid="time-week-total">
          {t('weekTotal', { hours: hoursText(weekTotal, locale) })}
        </p>
        {canLog ? (
          <div className="flex flex-col gap-2 md:flex-row md:items-end">
            {tasks.length > 0 ? (
              <div className="space-y-1">
                <Label htmlFor="time-task">{t('taskOptional')}</Label>
                <Select value={taskId || ALL} onValueChange={(value) => setTaskId(value === ALL ? '' : value)}>
                  <SelectTrigger id="time-task" className="h-11 md:h-9 md:w-56" data-testid="time-task">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{t('noTask')}</SelectItem>
                    {tasks
                      .filter((task) => task.status !== 'cancelled')
                      .map((task) => (
                        <SelectItem key={task._id} value={task._id}>
                          {task.title}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="space-y-1">
              <Label htmlFor="time-note">{t('note')}</Label>
              <Input id="time-note" className="h-11 md:h-9 md:w-72" maxLength={500} value={note} placeholder={t('notePlaceholder')} onChange={(event) => setNote(event.target.value)} data-testid="time-note" />
            </div>
            <Button type="button" className="h-11 md:h-9" disabled={saving} onClick={() => void save()} data-testid="time-save">
              {saving ? t('saving') : t('save')}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function EntriesSection({ projectId, canLog, canManage, users }: Omit<Props, 'canViewFinancials'>) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `time.ui.${key}`, vars);
  const refresh = useRefreshTime(projectId);
  const [person, setPerson] = useState(ALL);
  const [page, setPage] = useState(1);
  const { entries, totals, pagination, isLoading, error, mutate } = useTimeEntries({
    projectId,
    userId: canManage ? (person === ALL ? undefined : person) : 'me',
    page,
    limit: LIST_LIMIT,
  });
  const showCost = entries.some((entry) => entry.cost !== undefined);
  const pages = pagination?.totalPages ?? 1;

  async function remove(entry: TimeEntryItem) {
    const result = await sendBusinessRequest(`/api/time-entries/${entry._id}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    await refresh();
  }

  const deleteButton = (entry: TimeEntryItem) =>
    canLog && entry.editable ? (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 text-destructive md:size-9"
        aria-label={t('deleteLabel', { name: entry.userName ?? '', date: formatDay(locale, entry.date) })}
        onClick={() => void remove(entry)}
        data-testid={`time-delete-${entry._id}`}
      >
        <Trash2Icon aria-hidden />
      </Button>
    ) : null;
  const clockedNote = (entry: TimeEntryItem) =>
    entry.fromShift ? (
      <span className="block text-xs text-muted-foreground" title={translate(locale, 'time.fromShift')} data-testid={`time-clocked-${entry._id}`}>
        {t('clocked')}
      </span>
    ) : null;

  return (
    <section className="space-y-3" aria-labelledby="time-entries-title">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="time-entries-title" className="font-heading text-lg font-semibold">
          {t('entries')}
        </h2>
        {canManage && users && users.length > 0 ? (
          <div className="w-full space-y-1 sm:w-60">
            <Label htmlFor="time-person-filter">{t('person')}</Label>
            <Select
              value={person}
              onValueChange={(value) => {
                setPerson(value);
                setPage(1);
              }}
            >
              <SelectTrigger id="time-person-filter" className="h-11 w-full md:h-9" data-testid="time-person-filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('everyone')}</SelectItem>
                {users.map((user) => (
                  <SelectItem key={user._id} value={user._id}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
      ) : isLoading && entries.length === 0 ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : entries.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border md:block">
            <Table data-testid="time-entries-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('date')}</TableHead>
                  <TableHead>{t('person')}</TableHead>
                  <TableHead className="text-right">{t('hours')}</TableHead>
                  <TableHead>{t('task')}</TableHead>
                  <TableHead>{t('noteColumn')}</TableHead>
                  {showCost ? <TableHead className="text-right">{t('cost')}</TableHead> : null}
                  <TableHead className="w-12">
                    <span className="sr-only">{t('actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry._id} data-testid={`time-entry-${entry._id}`}>
                    <TableCell className="whitespace-nowrap">{formatDay(locale, entry.date)}</TableCell>
                    <TableCell>{entry.userName ?? '–'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {t('hoursValue', { hours: hoursText(entry.hours, locale) })}
                      {clockedNote(entry)}
                    </TableCell>
                    <TableCell>{entry.task?.title ?? '–'}</TableCell>
                    <TableCell className="max-w-64 truncate">{entry.note ?? ''}</TableCell>
                    {showCost ? (
                      <TableCell className="text-right">
                        <MoneyOrHidden euros={entry.cost} fallback={<RateMissing locale={locale} />} />
                      </TableCell>
                    ) : null}
                    <TableCell>{deleteButton(entry)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="space-y-2 md:hidden">
            {entries.map((entry) => (
              <li key={entry._id} className="flex items-start justify-between gap-2 rounded-xl border p-3" data-testid={`time-entry-card-${entry._id}`}>
                <div className="min-w-0 space-y-0.5 text-sm">
                  <p className="font-medium">
                    {formatDay(locale, entry.date)} · {t('hoursValue', { hours: hoursText(entry.hours, locale) })}
                  </p>
                  <p className="text-muted-foreground">{entry.userName ?? '–'}</p>
                  {clockedNote(entry)}
                  {entry.task?.title ? <p className="truncate">{entry.task.title}</p> : null}
                  {entry.note ? <p className="break-words text-muted-foreground">{entry.note}</p> : null}
                  {showCost ? <MoneyOrHidden euros={entry.cost} fallback={<RateMissing locale={locale} />} /> : null}
                </div>
                {deleteButton(entry)}
              </li>
            ))}
          </ul>
          {pages > 1 ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span>{t('page', { page, pages })}</span>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  {t('previousPage')}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>
                  {t('nextPage')}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {totals && totals.byUser.length > 0 ? (
        <div className="rounded-xl border p-3" data-testid="time-totals">
          <h3 className="mb-2 text-sm font-semibold">{t('totals')}</h3>
          <ul className="space-y-1 text-sm">
            {totals.byUser.map((row) => (
              <li key={row.userId} className="flex justify-between gap-2">
                <span>{row.userName ?? '–'}</span>
                <span className="flex gap-3 tabular-nums">
                  <span>{t('hoursValue', { hours: hoursText(row.hours, locale) })}</span>
                  {/* Client report 17 Dec 2026 (R1): the cost next to the hours; the API omits it without projectFinancials. */}
                  {typeof row.cost === 'number' ? (
                    (row.hoursWithoutRate ?? 0) > 0 && (row.hoursWithoutRate ?? 0) >= row.hours ? (
                      <RateMissing locale={locale} className="min-w-20 text-right" />
                    ) : (
                      <MoneyOrHidden euros={row.cost} className="min-w-20 text-right" />
                    )
                  ) : null}
                </span>
              </li>
            ))}
            {typeof totals.cost === 'number' ? (
              <li className="flex justify-between gap-2 border-t pt-1 font-semibold" data-testid="time-totals-cost">
                <span>{t('totalAll')}</span>
                <span className="flex gap-3 tabular-nums">
                  <span>{t('hoursValue', { hours: hoursText(totals.hours, locale) })}</span>
                  <MoneyOrHidden euros={totals.cost} className="min-w-20 text-right" />
                </span>
              </li>
            ) : null}
          </ul>
          {typeof totals.hoursWithoutRate === 'number' && totals.hoursWithoutRate > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">{t('costWithoutRate', { hours: hoursText(totals.hoursWithoutRate, locale) })}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Garage report 18 Dec 2026 (FG4): an entry without an hourly cost rate says so instead of "–". */
function RateMissing({ locale, className = '' }: { locale: 'en' | 'fr'; className?: string }) {
  return (
    <span className={`text-xs text-amber-700 dark:text-amber-300 ${className}`} title={translate(locale, 'time.ui.rateMissingHint')} data-testid="time-rate-missing">
      {translate(locale, 'time.ui.rateMissing')}
    </span>
  );
}
