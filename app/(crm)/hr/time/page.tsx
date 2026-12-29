'use client';

import { Suspense, useMemo, useState } from 'react';

import { useSearchParams } from 'next/navigation';

import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, PencilIcon, PlusIcon, Undo2Icon } from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { DeleteButton } from '@/components/hr/DeleteButton';
import { HrFormPanel } from '@/components/hr/HrFormPanel';
import { ShiftRow, TypedHoursPanel, weekOf } from '@/components/hr/HrTime';
import { Empty, formatDay, formatMonth, hrCount, HrNav, hrText, Pill, Section } from '@/components/hr/shared';
import { useHrAccess } from '@/components/hr/useHrAccess';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useStaffTime } from '@/hooks/useHr';
import { addDays, businessToday } from '@/lib/calendar/view';
import { formatMinutes } from '@/lib/hr/time';
import type { ApprovalResult, ShiftView } from '@/lib/hr/types';

const monthOf = (day: string) => {
  const from = `${day.slice(0, 7)}-01`;
  return { from, to: addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1) };
};

/** Working hours of the staff: totals per person, hours per project and customer, and the clock-ins to approve. */
function StaffTimeContent() {
  const { locale } = useLocale();
  const t = hrText(locale);
  const params = useSearchParams();
  const { loading, allowed, can } = useHrAccess('/hr/time');
  const [mode, setMode] = useState<'week' | 'month'>('week');
  const [anchor, setAnchor] = useState(() => businessToday());
  const range = useMemo(() => (mode === 'week' ? weekOf(anchor) : monthOf(anchor)), [mode, anchor]);
  const { time, error, mutate } = useStaffTime(range, allowed && !loading);
  const [employee, setEmployee] = useState(params.get('employee') ?? '');
  const [onlySubmitted, setOnlySubmitted] = useState(params.get('show') === 'submitted');
  const [editing, setEditing] = useState<ShiftView | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [conflicts, setConflicts] = useState<ApprovalResult['conflicts']>([]);
  if (!loading && !allowed) return null;

  const people = new Map((time?.employees ?? []).map((row) => [row._id, row]));
  const shifts = (time?.shifts ?? []).filter((row) => (!employee || row.employeeId === employee) && (!onlySubmitted || row.status === 'submitted'));
  const toApprove = shifts.filter((row) => row.status === 'submitted');
  const row = editing === 'new' ? null : editing;
  const move = (step: 1 | -1) => setAnchor(mode === 'week' ? addDays(range.from, step * 7) : step === 1 ? addDays(range.to, 1) : addDays(range.from, -1));

  async function approve(ids: string[], typedHours?: 'add' | 'replace' | 'keep') {
    if (ids.length === 0) return;
    setBusy(true);
    const result = await sendBusinessRequest<{ item: ApprovalResult }>('/api/hr/time/approve', 'POST', { ids, ...(typedHours ? { typedHours } : {}) });
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    const { approved, sent, problems, conflicts: typed } = result.data.item;
    if (approved) toast.success(hrCount(locale, 'time.approved', approved));
    else if (sent) toast.success(hrCount(locale, 'time.sent', sent));
    for (const problem of problems.slice(0, 3)) toast.error(`${problem.name}, ${formatDay(locale, problem.day)}${locale === 'fr' ? ' : ' : ': '}${apiMessageText(locale, problem.message)}`);
    if (!typedHours) setConflicts(typed);
    await mutate();
  }
  async function reopen(id: string) {
    const result = await sendBusinessRequest(`/api/hr/time/${id}/reopen`, 'POST');
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    else toast.success(t('time.reopened'));
    await mutate();
  }

  return (
    <CrmShell title={t('time.title')}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{t('time.title')}</h1>
            <p className="max-w-3xl text-sm text-muted-foreground">
              {t('time.subtitle')}
              {time?.teamOnly ? <span data-testid="hr-time-team"> {t('time.teamOnly')}</span> : null}
            </p>
          </div>
          <HrNav current="time" t={t} can={can} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['week', 'month'] as const).map((value) => (
              <Button key={value} type="button" size="sm" variant={mode === value ? 'default' : 'outline'} aria-pressed={mode === value} className="min-h-11 sm:min-h-9" onClick={() => setMode(value)} data-testid={`hr-time-${value}`}>
                {t(`time.${value}`)}
              </Button>
            ))}
            <Button type="button" size="icon" variant="outline" className="size-11 sm:size-9" aria-label={t(mode === 'week' ? 'time.previousWeek' : 'time.previousMonth')} onClick={() => move(-1)} data-testid="hr-time-previous">
              <ChevronLeftIcon className="size-4" aria-hidden />
            </Button>
            <span className="min-w-40 text-center text-sm font-medium" data-testid="hr-time-range">
              {mode === 'week' ? `${formatDay(locale, range.from)} – ${formatDay(locale, range.to)}` : formatMonth(locale, range.from.slice(0, 7))}
            </span>
            <Button type="button" size="icon" variant="outline" className="size-11 sm:size-9" aria-label={t(mode === 'week' ? 'time.nextWeek' : 'time.nextMonth')} onClick={() => move(1)}>
              <ChevronRightIcon className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('hrTime', 'export') ? (
              <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                <a href={`/api/hr/time/export?from=${range.from}&to=${range.to}`} data-testid="hr-time-export">
                  <DownloadIcon className="size-4" aria-hidden />
                  {t('time.export')}
                </a>
              </Button>
            ) : null}
            {can('hrTime', 'create') ? (
              <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setEditing('new')} data-testid="hr-time-add">
                <PlusIcon className="size-4" aria-hidden />
                {t('time.add')}
              </Button>
            ) : null}
          </div>
        </div>
        {error ? (
          <ErrorMessage message={apiMessageText(locale, error.message)} />
        ) : !time ? (
          <Skeleton className="h-96 w-full rounded-2xl" />
        ) : (
          <>
            {time.waiting.length > 0 && can('hrTime', 'manage') ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100" data-testid="hr-time-waiting">
                <p>{hrCount(locale, 'time.waiting', time.waiting.length)}</p>
                <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void approve(time.waiting)} data-testid="hr-time-waiting-send">
                  {t('time.waitingSend')}
                </Button>
              </div>
            ) : null}
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Section title={t('time.people')} testId="hr-time-people">
                {time.employees.length === 0 ? (
                  <Empty>{t(time.teamOnly ? 'time.teamEmpty' : 'list.empty')}</Empty>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {time.employees.map((person) => (
                      <li key={person._id}>
                        <button type="button" aria-pressed={employee === person._id} onClick={() => setEmployee(employee === person._id ? '' : person._id)} className="flex min-h-12 w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-left text-sm hover:bg-muted/40 aria-pressed:bg-muted">
                          <span className="min-w-0 flex-1 basis-40">
                            <span className="block truncate font-medium">{person.name}</span>
                            <span className="flex flex-wrap gap-1.5 empty:hidden">
                              {person.open ? <Pill tone="blue">{t('shiftStatuses.open')}</Pill> : null}
                              {person.toApprove ? <Pill tone="amber">{`${t('shiftStatuses.submitted')} (${person.toApprove})`}</Pill> : null}
                            </span>
                          </span>
                          {([['worked', person.totals.worked], ['expectedSoFar', person.totals.expected], ['overtime', person.totals.overtime]] as const).map(([key, minutes]) => (
                            <span key={key} className="text-right">
                              <span className="block text-xs text-muted-foreground">{t(`time.${key}`)}</span>
                              <span className={key === 'overtime' && minutes > 0 ? 'font-semibold text-amber-700 tabular-nums dark:text-amber-400' : 'font-medium tabular-nums'}>{formatMinutes(minutes)}</span>
                            </span>
                          ))}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title={t('time.projects')} testId="hr-time-projects">
                {time.projects.length === 0 ? (
                  <Empty>{t('time.noShifts')}</Empty>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {time.projects.map((item) => (
                      <li key={item.project?._id ?? 'none'} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="block font-medium break-words">{item.project?.label ?? t('time.noProject')}</span>
                          <span className="block text-xs text-muted-foreground">{[item.project?.client, hrCount(locale, 'time.peopleCount', item.people)].filter(Boolean).join(' · ')}</span>
                        </span>
                        <span className="font-semibold whitespace-nowrap tabular-nums">{formatMinutes(item.minutes)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
            <Section
              title={t('time.shifts')}
              action={
                can('hrTime', 'manage') && toApprove.length ? (
                  <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void approve(toApprove.map((item) => item._id))} data-testid="hr-time-approve-all">
                    <CheckIcon className="size-4" aria-hidden />
                    {t('time.approveAll', { count: toApprove.length })}
                  </Button>
                ) : null
              }
              testId="hr-time-shifts"
            >
              <div className="flex flex-wrap items-center gap-3">
                <select aria-label={t('time.employee')} className="h-11 max-w-full rounded-md border bg-background px-2 text-sm sm:h-9" value={employee} onChange={(event) => setEmployee(event.target.value)}>
                  <option value="">{t('time.all')}</option>
                  {time.employees.map((person) => (
                    <option key={person._id} value={person._id}>
                      {person.name}
                    </option>
                  ))}
                </select>
                <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
                  <Checkbox checked={onlySubmitted} onCheckedChange={(next) => setOnlySubmitted(next === true)} />
                  {t('time.onlyToApprove')}
                </label>
              </div>
              {shifts.length === 0 ? (
                <Empty>{t('time.noShifts')}</Empty>
              ) : (
                <ul className="divide-y rounded-xl border">
                  {shifts.map((shift) => {
                    const name = people.get(shift.employeeId)?.name ?? '';
                    const what = `${name}, ${formatDay(locale, shift.day)}`;
                    return (
                      <ShiftRow
                        key={shift._id}
                        shift={shift}
                        name={name}
                        locale={locale}
                        actions={
                          <span className="flex items-center">
                            {shift.status === 'submitted' && can('hrTime', 'manage') ? (
                              <Button type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={busy} onClick={() => void approve([shift._id])} data-testid={`hr-approve-${shift._id}`}>
                                <CheckIcon className="size-4" aria-hidden />
                                {t('time.approve')}
                              </Button>
                            ) : null}
                            {shift.status === 'approved' && can('hrTime', 'manage') ? (
                              <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('time.reopen')} (${what})`} title={t('time.reopen')} onClick={() => void reopen(shift._id)}>
                                <Undo2Icon className="size-4" aria-hidden />
                              </Button>
                            ) : null}
                            {shift.status !== 'approved' && can('hrTime', 'edit') ? (
                              <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('actions.edit')} (${what})`} title={t('actions.edit')} onClick={() => setEditing(shift)}>
                                <PencilIcon className="size-4" aria-hidden />
                              </Button>
                            ) : null}
                            {shift.status !== 'approved' && can('hrTime', 'delete') ? <DeleteButton url={`/api/hr/time/${shift._id}`} label={`${t('actions.delete')} (${what})`} locale={locale} onDeleted={() => mutate()} /> : null}
                          </span>
                        }
                      />
                    );
                  })}
                </ul>
              )}
            </Section>
          </>
        )}
      </div>
      {conflicts.length > 0 ? (
        <TypedHoursPanel
          conflicts={conflicts}
          locale={locale}
          onOpenChange={(next) => (next ? undefined : setConflicts([]))}
          onChoose={async (choices) => {
            for (const choice of ['replace', 'add', 'keep'] as const) await approve(choices[choice], choice);
            setConflicts([]);
          }}
        />
      ) : null}
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={(next) => (next ? undefined : setEditing(null))}
          title={t(row ? 'time.editTitle' : 'time.addTitle')}
          fields={[
            { name: 'employeeId', label: t('time.employee'), type: 'select', required: true, wide: true, options: row ? [{ value: row.employeeId, label: people.get(row.employeeId)?.name ?? '' }] : [{ value: '', label: t('time.chooseEmployee') }, ...(time?.employees ?? []).map((person) => ({ value: person._id, label: person.name }))] },
            { name: 'date', label: t('time.date'), type: 'date', required: true },
            { name: 'breakMinutes', label: t('time.breakMinutes'), type: 'number' },
            { name: 'start', label: t('time.start'), type: 'time', required: true },
            { name: 'end', label: t('time.end'), type: 'time', required: true, hint: t('time.endHint') },
            { name: 'projectId', label: t('time.project'), type: 'project', wide: true, placeholder: t('time.noProject'), current: row?.project ? { _id: row.project._id, name: row.project.label } : null },
            { name: 'note', label: t('time.note'), maxLength: 500, wide: true },
          ]}
          initial={{ employeeId: row?.employeeId ?? employee, date: row?.day ?? businessToday(), breakMinutes: String(row?.pausedMinutes ?? 30), start: row?.start ?? '', end: row?.end ?? '', projectId: row?.project?._id ?? '', note: row?.note ?? '' }}
          submit={(values) => (row ? sendBusinessRequest(`/api/hr/time/${row._id}`, 'PUT', values) : sendBusinessRequest('/api/hr/time', 'POST', values))}
          onSaved={() => mutate()}
          locale={locale}
          testId="hr-shift-form"
        />
      ) : null}
    </CrmShell>
  );
}

export default function StaffTimePage() {
  return (
    <Suspense fallback={null}>
      <StaffTimeContent />
    </Suspense>
  );
}
