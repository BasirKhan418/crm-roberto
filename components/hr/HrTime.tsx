'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { CoffeeIcon, Loader2Icon, LogInIcon, LogOutIcon, PencilIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { RecordPicker } from '@/components/contacts/RecordPicker';
import { Empty, Figure, formatDay, hrText, Pill, Section, type Locale, type Tone } from '@/components/hr/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useOwnTime } from '@/hooks/useHr';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { addDays, businessToday, dayDate, startOfWeekDay, zonedTime } from '@/lib/calendar/view';
import { DEFAULT_BREAK_MINUTES, type ClockAction } from '@/lib/hr/constants';
import { formatMinutes, scheduledMinutes, weeklyMinutes, workedMinutes, type ScheduleDay } from '@/lib/hr/time';
import type { ShiftView, TimeTotalsSummary } from '@/lib/hr/types';

export const SHIFT_TONES: Record<string, Tone> = { open: 'blue', submitted: 'amber', approved: 'green' };
export const weekOf = (day: string) => ({ from: startOfWeekDay(day), to: addDays(startOfWeekDay(day), 6) });
const weekdayName = (locale: Locale, day: number) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', timeZone: 'UTC' }).format(dayDate(`2024-01-0${day}`));

export function TotalsRow({ totals, locale }: { totals: TimeTotalsSummary; locale: Locale }) {
  const t = hrText(locale);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Figure label={t('time.worked')} value={formatMinutes(totals.worked)} testId="hr-time-worked" />
      <Figure label={t('time.expected')} value={formatMinutes(totals.expected)} />
      <Figure label={t('time.overtime')} value={formatMinutes(totals.overtime)} tone={totals.overtime > 0 ? 'amber' : undefined} />
      <Figure label={t('time.difference')} value={`${totals.difference > 0 ? '+' : ''}${formatMinutes(totals.difference)}`} />
    </div>
  );
}

export function ShiftRow({ shift, name, locale, actions }: { shift: ShiftView; name?: string; locale: Locale; actions?: ReactNode }) {
  const t = hrText(locale);
  return (
    <li className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid={`hr-shift-${shift._id}`}>
      <div className="min-w-0 flex-1 basis-52 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {name ? <span className="font-medium">{name}</span> : null}
          <span className={name ? 'text-muted-foreground' : 'font-medium'}>{formatDay(locale, shift.day)}</span>
          <Pill tone={SHIFT_TONES[shift.status]}>{t(`shiftStatuses.${shift.status}`)}</Pill>
          {shift.toCheck ? <Pill tone="red">{t('time.toCheck')}</Pill> : null}
          {shift.onProject ? <Pill>{t('time.onProject')}</Pill> : null}
        </div>
        <p className="text-xs break-words text-muted-foreground">
          {[`${shift.start} – ${shift.end ?? '…'}`, shift.pausedMinutes ? t('time.break', { minutes: shift.pausedMinutes }) : null, shift.project ? [shift.project.label, shift.project.client].filter(Boolean).join(', ') : null, shift.note].filter(Boolean).join(' · ')}
        </p>
      </div>
      <span className="font-semibold whitespace-nowrap tabular-nums">{formatMinutes(shift.workedMinutes)}</span>
      {actions}
    </li>
  );
}

/**
 * Clock in, break, clock out: the first thing on « My HR space » and « My day ». The server sets the time; nothing is
 * shown to someone without an employee file.
 */
export function ClockCard({ locale, canPickProject, showWeek = false }: { locale: Locale; canPickProject: boolean; showWeek?: boolean }) {
  const t = hrText(locale);
  const { time, error, mutate } = useOwnTime(weekOf(businessToday()));
  const [projectId, setProjectId] = useState('');
  const [busy, setBusy] = useState<ClockAction | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(timer);
  }, []);
  if (error || !time) return null;
  const { open } = time;
  const today = businessToday(now);

  async function clock(action: ClockAction) {
    setBusy(action);
    const result = await sendBusinessRequest('/api/hr/me/time', 'POST', { action, ...(action === 'in' && projectId ? { projectId } : {}) });
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    setNow(new Date());
    await mutate();
    setBusy(null);
  }
  const button = (action: ClockAction, label: string, Icon: typeof LogInIcon, variant: 'default' | 'outline' = 'default') => (
    <Button type="button" variant={variant} className="min-h-12 flex-1 text-base sm:flex-none sm:px-6" disabled={busy !== null} onClick={() => void clock(action)} data-testid={`hr-clock-${action}`}>
      {busy === action ? <Loader2Icon className="size-5 animate-spin" aria-hidden /> : <Icon className="size-5" aria-hidden />}
      {label}
    </Button>
  );

  return (
    <section className="space-y-3 rounded-2xl border bg-background p-4" data-testid="hr-clock" aria-label={t('time.myHours')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0" role="status">
          <p className="text-lg font-semibold" data-testid="hr-clock-state">
            {!open ? t('time.notWorking') : open.onBreak ? t('time.onBreak') : t('time.working', { time: zonedTime(new Date(open.clockIn)) })}
          </p>
          <p className="text-sm text-muted-foreground">{open ? [formatMinutes(workedMinutes(open, now)), open.project?.label].filter(Boolean).join(' · ') : `${t('time.thisWeek')} · ${formatMinutes(time.totals.worked)}`}</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {!open ? button('in', t('time.clockIn'), LogInIcon) : null}
          {open && !open.onBreak ? button('break_start', t('time.breakStart'), CoffeeIcon, 'outline') : null}
          {open?.onBreak ? button('break_end', t('time.breakEnd'), CoffeeIcon) : null}
          {open ? button('out', t('time.clockOut'), LogOutIcon, open.onBreak ? 'outline' : 'default') : null}
        </div>
      </div>
      {open && open.day < today ? <p className="text-sm text-amber-700 dark:text-amber-400">{t('time.forgotten', { date: formatDay(locale, open.day, 'long') })}</p> : null}
      {!open && canPickProject ? (
        <div className="max-w-md space-y-1.5">
          <label htmlFor="hr-clock-project" className="text-sm font-medium">
            {t('time.project')}
          </label>
          <RecordPicker id="hr-clock-project" source="project" value={projectId} onChange={(value) => setProjectId(value)} noneLabel={t('time.noProject')} testId="hr-clock-project" />
        </div>
      ) : null}
      {showWeek ? (
        <>
          {/* Without any clock-in the planned hours would only read as missing hours. */}
          {time.shifts.length ? <TotalsRow totals={time.totals} locale={locale} /> : null}
          {time.shifts.length ? (
            <ul className="divide-y rounded-xl border">
              {time.shifts.map((shift) => (
                <ShiftRow key={shift._id} shift={shift} locale={locale} />
              ))}
            </ul>
          ) : (
            <Empty>{t('time.noShifts')}</Empty>
          )}
        </>
      ) : null}
    </section>
  );
}

// ── weekly schedule ──────────────────────────────────────────────────────────

export function ScheduleSection({ schedule, locale, onEdit, action }: { schedule: { custom: boolean; days: ScheduleDay[] }; locale: Locale; onEdit?: () => void; action?: ReactNode }) {
  const t = hrText(locale);
  return (
    <Section
      title={t('time.schedule')}
      hint={`${t(schedule.custom ? 'time.scheduleOwn' : 'time.scheduleCompany')} · ${t('time.scheduleTotal', { hours: formatMinutes(weeklyMinutes(schedule.days)) })}`}
      action={
        <div className="flex flex-wrap gap-2">
          {action}
          {onEdit ? (
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onEdit} data-testid="hr-schedule-edit">
              <PencilIcon className="size-4" aria-hidden />
              {t('time.scheduleEdit')}
            </Button>
          ) : null}
        </div>
      }
      testId="hr-schedule"
    >
      <dl className="divide-y rounded-xl border text-sm">
        {[1, 2, 3, 4, 5, 6, 7].map((day) => {
          const row = schedule.days.find((item) => item.day === day);
          return (
            <div key={day} className="flex items-center justify-between gap-3 px-3 py-1.5">
              <dt className="capitalize">{weekdayName(locale, day)}</dt>
              <dd className={row ? 'text-right tabular-nums' : 'text-muted-foreground'}>
                {row ? (
                  <>
                    {row.start} – {row.end} <span className="text-xs text-muted-foreground">({formatMinutes(scheduledMinutes(row))})</span>
                  </>
                ) : (
                  t('time.dayOff')
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </Section>
  );
}

export function SchedulePanel({ url, schedule, locale, onOpenChange, onSaved }: { url: string; schedule: { custom: boolean; days: ScheduleDay[] }; locale: Locale; onOpenChange: (open: boolean) => void; onSaved: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const first = schedule.days[0];
  const [days, setDays] = useState(() => [1, 2, 3, 4, 5, 6, 7].map((day) => {
    const row = schedule.days.find((item) => item.day === day);
    return { day, on: Boolean(row), start: row?.start ?? first?.start ?? '08:00', end: row?.end ?? first?.end ?? '16:30', breakMinutes: String(row?.breakMinutes ?? DEFAULT_BREAK_MINUTES) };
  }));
  const [saving, setSaving] = useState(false);
  const snapshot = useDirtySnapshot(days, 'schedule');
  const guard = useUnsavedChangesGuard({ isDirty: snapshot.dirty, onSave: () => save(false) });
  const close = () => guard.requestLeave(() => onOpenChange(false));
  const set = (day: number, change: Partial<(typeof days)[number]>) => setDays((current) => current.map((row) => (row.day === day ? { ...row, ...change } : row)));
  const chosen = days.filter((row) => row.on).map((row) => ({ day: row.day, start: row.start, end: row.end, breakMinutes: Number(row.breakMinutes) || 0 }));

  async function save(reset: boolean): Promise<boolean> {
    setSaving(true);
    const result = await sendBusinessRequest(url, 'PUT', { schedule: reset ? null : chosen });
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return false;
    }
    toast.success(t('actions.saved'));
    await onSaved();
    guard.allowLeave();
    onOpenChange(false);
    return true;
  }
  return (
    <ResponsivePanel open onOpenChange={(next) => (next ? undefined : close())} title={t('time.schedule')} description={t('time.scheduleTotal', { hours: formatMinutes(weeklyMinutes(chosen)) })} testId="hr-schedule-form">
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save(false);
        }}
        className="space-y-4 pt-2"
        noValidate
      >
        <fieldset disabled={saving} className="space-y-2">
          {days.map((row) => {
            const name = weekdayName(locale, row.day);
            return (
              <div key={row.day} className="space-y-2 rounded-xl border p-3">
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium capitalize sm:min-h-7">
                  <Checkbox checked={row.on} onCheckedChange={(next) => set(row.day, { on: next === true })} data-testid={`hr-schedule-${row.day}`} />
                  {name}
                </label>
                {row.on ? (
                  <div className="grid grid-cols-3 gap-2">
                    <Input type="time" value={row.start} aria-label={`${name}, ${t('time.start')}`} onChange={(event) => set(row.day, { start: event.target.value })} />
                    <Input type="time" value={row.end} aria-label={`${name}, ${t('time.end')}`} onChange={(event) => set(row.day, { end: event.target.value })} />
                    <Input inputMode="numeric" value={row.breakMinutes} aria-label={`${name}, ${t('time.breakMinutes')}`} title={t('time.breakMinutes')} onChange={(event) => set(row.day, { breakMinutes: event.target.value.replace(/\D/g, '') })} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </fieldset>
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          {schedule.custom ? (
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={saving} onClick={() => void save(true)}>
              {t('time.scheduleReset')}
            </Button>
          ) : null}
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={close}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving || chosen.length === 0} data-testid="hr-schedule-submit">
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
