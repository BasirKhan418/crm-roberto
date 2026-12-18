'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { useRouter } from 'next/navigation';

import { Loader2Icon, PlusIcon, Trash2Icon, WrenchIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AppointmentGarageFields, emptyAppointmentGarage, type AppointmentGarageValue } from '@/components/garage/AppointmentGarageFields';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { usesVehicles } from '@/lib/industry/modules';
import { hasModuleActionAccess } from '@/lib/route-access';
import type { CalendarFeedItem } from '@/hooks/useCalendar';
import { CALENDAR_EVENT_TYPES } from '@/lib/calendar/feed-rules';
import { zonedDay, zonedTime, zonedWallTimeToUtc } from '@/lib/calendar/view';
import { cn } from '@/lib/utils';
import { translate } from '@/lib/i18n/messages';
import { formatConflict } from '@/lib/planning/conflict-text';
import type { PlanningConflict } from '@/lib/planning/conflicts';

export const REMINDER_PRESETS = [0, 5, 15, 30, 60, 120, 1440, 2880] as const;

type Reminder = { minutesBefore: number; inApp: boolean; email: boolean };

type FormState = {
  title: string;
  type: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
  description: string;
  attendeeUserIds: string[];
  clientId: string;
  projectId: string;
  reminders: Reminder[];
  /** Garage sector: vehicle, bay, intervention and the confirmation email. */
  garage: AppointmentGarageValue;
};

export type AppointmentDraft = { day: string; time: string | null; projectId?: string | null; resourceId?: string | null; userId?: string | null; endTime?: string | null };

const pad = (value: number) => String(value).padStart(2, '0');

function plusOneHour(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return `${pad(Math.min(23, hour + 1))}:${pad(minute)}`;
}

function initialState(item: CalendarFeedItem | null, draft: AppointmentDraft | null): FormState {
  if (item?.event) {
    const start = new Date(item.start);
    const end = new Date(item.end);
    const event = item.event as NonNullable<CalendarFeedItem['event']> & {
      type?: string;
      description?: string | null;
      location?: string | null;
      attendeeUserIds?: string[];
      clientId?: string | null;
      projectId?: string | null;
      reminders?: Array<{ minutesBefore: number; channels: string[] }>;
      vehicleId?: string | null;
      resourceId?: string | null;
      resourceIds?: string[];
      departmentKey?: string | null;
      estimatedMinutes?: number | null;
      interventionType?: string | null;
    };
    return {
      title: item.title,
      type: event.type ?? 'appointment',
      allDay: item.allDay,
      startDate: item.allDay ? item.start.slice(0, 10) : zonedDay(start),
      startTime: item.allDay ? '09:00' : zonedTime(start),
      endDate: item.allDay ? item.end.slice(0, 10) : zonedDay(end),
      endTime: item.allDay ? '10:00' : zonedTime(end),
      location: event.location ?? '',
      description: event.description ?? '',
      attendeeUserIds: [...(event.attendeeUserIds ?? [])],
      clientId: event.clientId ?? '',
      projectId: event.projectId ?? '',
      reminders: (event.reminders ?? []).map((reminder) => ({
        minutesBefore: reminder.minutesBefore,
        inApp: reminder.channels.includes('in_app'),
        email: reminder.channels.includes('email'),
      })),
      garage: {
        vehicleId: event.vehicleId ?? '',
        resourceId: event.resourceId ?? '',
        extraResourceIds: (event.resourceIds ?? []).filter((id) => id !== event.resourceId),
        interventionType: event.interventionType ?? '',
        notifyCustomer: false,
        departmentKey: event.departmentKey ?? '',
        estimatedMinutes: event.estimatedMinutes ? String(event.estimatedMinutes) : '',
      },
    };
  }
  const day = draft?.day ?? new Date().toISOString().slice(0, 10);
  const time = draft?.time ?? '09:00';
  return {
    title: '',
    type: 'appointment',
    allDay: false,
    startDate: day,
    startTime: time,
    endDate: day,
    endTime: draft?.endTime && draft.endTime > time ? draft.endTime : plusOneHour(time),
    location: '',
    description: '',
    attendeeUserIds: draft?.userId ? [draft.userId] : [],
    clientId: '',
    projectId: draft?.projectId ?? '',
    reminders: [],
    garage: { ...emptyAppointmentGarage, resourceId: draft?.resourceId ?? '' },
  };
}

/** M03/F4: create / edit / view an appointment (Sheet on desktop, Drawer on mobile). Times are Europe/Luxembourg. */
export function AppointmentForm({
  open,
  onOpenChange,
  item,
  draft,
  users,
  projects,
  canViewClients,
  canEdit,
  canDelete,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: CalendarFeedItem | null;
  draft: AppointmentDraft | null;
  users: Array<{ _id: string; name: string }> | null;
  projects: Array<{ _id: string; number: string; name: string }> | null;
  canViewClients: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onSaved: () => Promise<unknown> | void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `calendar.ui.form.${key}`, vars);
  const [state, setState] = useState<FormState>(() => initialState(item, draft));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isEdit = Boolean(item);
  const readOnly = isEdit && (!canEdit || Boolean(item?.readOnly));
  const router = useRouter();
  const { user: me } = useAuthMe();
  const garage = usesVehicles(me);
  const canCreateOrders = hasModuleActionAccess({ role: me?.role, modulePermissions: me?.modulePermissions, moduleKey: 'projects', action: 'create' });
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [conflicts, setConflicts] = useState<string[]>([]);
  // Spec P05 / §3: the dialog says what is already booked before saving. A booking that reserves (equipment, customer
  // vehicle, reservation) is refused on save; an ordinary appointment only warns (the person may still attend).
  const busyKey = JSON.stringify([
    state.attendeeUserIds,
    garage ? [...new Set([state.garage.resourceId, ...state.garage.extraResourceIds].filter(Boolean))] : [],
    garage && state.clientId ? state.garage.vehicleId || null : null,
    state.startDate,
    state.endDate,
    state.startTime,
    state.endTime,
    state.allDay,
    item?.recordId ?? null,
  ]);
  const busyRequest = useMemo(() => {
    const [userIds, resourceIds, vehicleId, startDate, endDate, startTime, endTime, allDay, recordId] = JSON.parse(busyKey) as [string[], string[], string | null, string, string, string, string, boolean, string | null];
    if (readOnly || !startDate || (userIds.length === 0 && resourceIds.length === 0 && !vehicleId)) return null;
    const lastDay = endDate || startDate;
    const start = zonedWallTimeToUtc(startDate, allDay ? '00:00' : startTime || '00:00');
    const end = zonedWallTimeToUtc(lastDay, allDay ? '23:59' : endTime || startTime || '00:00');
    if (end.getTime() <= start.getTime() || lastDay < startDate) return null;
    return {
      key: busyKey,
      reserving: resourceIds.length > 0 || Boolean(vehicleId),
      body: { userIds, resourceIds, vehicleId, startDate, endDate: lastDay, start: start.toISOString(), end: end.toISOString(), exclude: recordId ? { eventIds: [recordId] } : undefined },
    };
  }, [busyKey, readOnly]);
  const [busyResult, setBusyResult] = useState<{ key: string; conflicts: PlanningConflict[] } | null>(null);
  useEffect(() => {
    if (!busyRequest) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/planning/conflicts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(busyRequest.body), signal: controller.signal });
        if (!response.ok) return;
        const json = (await response.json()) as { conflicts?: PlanningConflict[] };
        setBusyResult({ key: busyRequest.key, conflicts: json.conflicts ?? [] });
      } catch {
        // Aborted or offline: the server check on save still applies.
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [busyRequest]);
  const busy = busyRequest && busyResult?.key === busyRequest.key ? busyResult.conflicts : [];
  const reserving = state.type === 'reservation' || Boolean(busyRequest?.reserving);
  const eventMeta = (item?.event ?? null) as { clientId?: string | null; projectId?: string | null; confirmationSentAt?: string | null } | null;
  const tg = (key: string, vars?: Record<string, string>) => translate(locale, `garage.appointments.${key}`, vars);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setState((prev) => ({ ...prev, [key]: value }));
  const setReminder = (index: number, patch: Partial<Reminder>) =>
    setState((prev) => ({ ...prev, reminders: prev.reminders.map((reminder, position) => (position === index ? { ...reminder, ...patch } : reminder)) }));

  function instants() {
    if (state.allDay) {
      return { start: `${state.startDate}T00:00:00.000Z`, end: `${state.endDate || state.startDate}T00:00:00.000Z` };
    }
    return {
      start: zonedWallTimeToUtc(state.startDate, state.startTime || '00:00').toISOString(),
      end: zonedWallTimeToUtc(state.endDate || state.startDate, state.endTime || state.startTime || '00:00').toISOString(),
    };
  }

  function validate(): Record<string, string> {
    const out: Record<string, string> = {};
    if (!state.title.trim()) out.title = translate(locale, 'calendar.validation.titleRequired');
    if (!state.startDate) out.start = translate(locale, 'calendar.validation.invalidDate');
    else {
      const { start, end } = instants();
      if (new Date(end).getTime() < new Date(start).getTime()) out.end = t('endBeforeStart');
    }
    for (const [index, reminder] of state.reminders.entries()) {
      if (!reminder.inApp && !reminder.email) out[`reminders.${index}`] = translate(locale, 'calendar.validation.channelRequired');
    }
    return out;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly) return;
    const local = validate();
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    setSaving(true);
    const { start, end } = instants();
    const body: Record<string, unknown> = {
      title: state.title.trim(),
      type: state.type,
      allDay: state.allDay,
      start,
      end,
      location: state.location,
      description: state.description,
      projectId: state.projectId || null,
      reminders: state.reminders.map((reminder) => ({
        minutesBefore: reminder.minutesBefore,
        channels: [...(reminder.inApp ? ['in_app'] : []), ...(reminder.email ? ['email'] : [])],
      })),
    };
    if (users) body.attendeeUserIds = state.attendeeUserIds;
    if (canViewClients) body.clientId = state.clientId || null;
    if (garage) {
      body.vehicleId = state.clientId ? state.garage.vehicleId || null : null;
      body.resourceId = state.garage.resourceId || null;
      body.resourceIds = state.garage.resourceId ? [state.garage.resourceId, ...state.garage.extraResourceIds.filter((id) => id !== state.garage.resourceId)] : state.garage.extraResourceIds;
      body.departmentKey = state.garage.departmentKey || null;
      body.estimatedMinutes = state.garage.estimatedMinutes ? Number(state.garage.estimatedMinutes) : null;
      body.interventionType = state.garage.interventionType;
      if (state.garage.notifyCustomer && state.clientId) body.notifyCustomer = true;
    }
    const result = await sendBusinessRequest<{ confirmation?: string }>(isEdit ? `/api/calendar/${item!.recordId}` : '/api/calendar', isEdit ? 'PATCH' : 'POST', body);
    setSaving(false);
    if (!result.ok) {
      const mapped: Record<string, string> = {};
      for (const [field, message] of Object.entries(apiFieldErrors(locale, result.errors))) {
        mapped[field.startsWith('reminders.') ? field.split('.').slice(0, 2).join('.') : field.split('.')[0]] = message;
      }
      setErrors(mapped);
      // Universal Planning spec P05: a double booking is refused with the list of what is already booked.
      const conflicts = (result.payload as { conflicts?: PlanningConflict[] } | undefined)?.conflicts ?? [];
      setConflicts(conflicts.map((row) => formatConflict(row, locale)));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setConflicts([]);
    toast.success(isEdit ? t('saved') : t('created'));
    const confirmation = result.data.confirmation;
    if (confirmation) (confirmation === 'sent' ? toast.success : toast.warning)(tg(`outcomes.${confirmation}`));
    await onSaved();
    onOpenChange(false);
  }

  /** Garage: the repair order of this appointment (customer, vehicle, times, bay and mechanics carried over). */
  async function createRepairOrder() {
    if (!item) return;
    setCreatingOrder(true);
    const result = await sendBusinessRequest<{ item: { _id: string; number: string } }>(`/api/calendar/${item.recordId}/repair-order`, 'POST', {});
    setCreatingOrder(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(tg('repairOrderCreated', { number: result.data.item.number }));
    await onSaved();
    onOpenChange(false);
    router.push(`/projects/${result.data.item._id}`);
  }

  async function remove() {
    if (!item) return;
    const result = await sendBusinessRequest(`/api/calendar/${item.recordId}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    await onSaved();
    onOpenChange(false);
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" id={`appointment-${key.replace('.', '-')}-error`} role="alert">
        {errors[key]}
      </p>
    ) : null;

  const reminderLabel = (minutes: number) =>
    (REMINDER_PRESETS as readonly number[]).includes(minutes)
      ? translate(locale, `calendar.ui.reminderOptions.${minutes}`)
      : translate(locale, 'calendar.ui.reminderOptions.custom', { count: minutes });

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={isEdit ? t('editTitle') : t('newTitle')} testId="appointment-form">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        {readOnly ? (
          <p className="rounded-md border bg-muted/40 p-2 text-sm text-muted-foreground" data-testid="appointment-readonly">
            {t('readOnlyNote')}
          </p>
        ) : null}
        <fieldset disabled={readOnly || saving} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="appointment-title">{t('title')}</Label>
            <Input
              id="appointment-title"
              value={state.title}
              maxLength={200}
              onChange={(event) => set('title', event.target.value)}
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? 'appointment-title-error' : undefined}
              data-testid="appointment-title"
            />
            {fieldError('title')}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="appointment-type">{t('type')}</Label>
              <select
                id="appointment-type"
                className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
                value={state.type}
                onChange={(event) => set('type', event.target.value)}
                data-testid="appointment-type"
              >
                {CALENDAR_EVENT_TYPES.filter((type) => type !== 'reservation' || state.type === 'reservation').map((type) => (
                  <option key={type} value={type}>
                    {translate(locale, `calendar.types.${type}`)}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex min-h-11 items-center gap-2 self-end text-sm sm:min-h-9">
              <Checkbox checked={state.allDay} onCheckedChange={(next) => set('allDay', next === true)} data-testid="appointment-all-day" />
              {t('allDay')}
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="appointment-start-date">{t('startDate')}</Label>
              <Input
                id="appointment-start-date"
                type="date"
                value={state.startDate}
                onChange={(event) => setState((prev) => ({ ...prev, startDate: event.target.value, endDate: prev.endDate < event.target.value ? event.target.value : prev.endDate }))}
                data-testid="appointment-start-date"
              />
              {fieldError('start')}
            </div>
            {!state.allDay ? (
              <div className="space-y-1.5">
                <Label htmlFor="appointment-start-time">{t('startTime')}</Label>
                <Input id="appointment-start-time" type="time" step={300} value={state.startTime} onChange={(event) => set('startTime', event.target.value)} data-testid="appointment-start-time" />
              </div>
            ) : (
              <div />
            )}
            <div className="space-y-1.5">
              <Label htmlFor="appointment-end-date">{t('endDate')}</Label>
              <Input id="appointment-end-date" type="date" value={state.endDate} onChange={(event) => set('endDate', event.target.value)} data-testid="appointment-end-date" />
              {fieldError('end')}
            </div>
            {!state.allDay ? (
              <div className="space-y-1.5">
                <Label htmlFor="appointment-end-time">{t('endTime')}</Label>
                <Input id="appointment-end-time" type="time" step={300} value={state.endTime} onChange={(event) => set('endTime', event.target.value)} data-testid="appointment-end-time" />
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="appointment-location">{t('location')}</Label>
            <Input id="appointment-location" value={state.location} maxLength={300} onChange={(event) => set('location', event.target.value)} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="appointment-description">{t('description')}</Label>
            <Textarea id="appointment-description" value={state.description} maxLength={5000} rows={3} onChange={(event) => set('description', event.target.value)} />
          </div>

          {users ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('attendees')}</legend>
              {users.length === 0 ? <p className="text-sm text-muted-foreground">{t('noUsers')}</p> : null}
              <div className="grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
                {users.map((user) => {
                  const checked = state.attendeeUserIds.includes(user._id);
                  return (
                    <label key={user._id} className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted/50 sm:min-h-9">
                      <Checkbox
                        checked={checked}
                        data-testid={`appointment-attendee-${user._id}`}
                        onCheckedChange={(next) =>
                          set('attendeeUserIds', next ? [...state.attendeeUserIds, user._id] : state.attendeeUserIds.filter((id) => id !== user._id))
                        }
                      />
                      <span className="truncate">{user.name}</span>
                    </label>
                  );
                })}
              </div>
              {fieldError('attendeeUserIds')}
            </fieldset>
          ) : null}

          {canViewClients && !readOnly ? (
            <div className="space-y-1.5" data-testid="appointment-client">
              <Label htmlFor="appointment-client-input">{t('client')}</Label>
              <ClientPicker inputId="appointment-client-input" value={state.clientId} onChange={(clientId) => set('clientId', clientId)} onClientSelected={() => undefined} inline />
              {fieldError('clientId')}
            </div>
          ) : null}

          {garage ? (
            <AppointmentGarageFields
              value={state.garage}
              onChange={(next) => set('garage', next)}
              clientId={state.clientId}
              start={state.startDate ? instants().start : null}
              end={state.startDate ? instants().end : null}
              attendeeUserIds={state.attendeeUserIds}
              eventId={item?.recordId ?? null}
              confirmationSentAt={eventMeta?.confirmationSentAt ?? null}
              onAddPeople={users ? (ids) => set('attendeeUserIds', [...new Set([...state.attendeeUserIds, ...ids])]) : undefined}
            />
          ) : null}

          {projects ? (
            <div className="space-y-1.5">
              <Label htmlFor="appointment-project">{t('project')}</Label>
              <select
                id="appointment-project"
                className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
                value={state.projectId}
                onChange={(event) => set('projectId', event.target.value)}
                data-testid="appointment-project"
              >
                <option value="">{t('noProject')}</option>
                {state.projectId && !projects.some((project) => project._id === state.projectId) ? <option value={state.projectId}>{state.projectId}</option> : null}
                {projects.map((project) => (
                  <option key={project._id} value={project._id}>
                    {project.number} · {project.name}
                  </option>
                ))}
              </select>
              {fieldError('projectId')}
            </div>
          ) : null}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('reminders')}</legend>
            {state.reminders.map((reminder, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2 rounded-md border p-2" data-testid={`appointment-reminder-${index}`}>
                <label className="sr-only" htmlFor={`appointment-reminder-${index}-when`}>
                  {t('reminderWhen')}
                </label>
                <select
                  id={`appointment-reminder-${index}-when`}
                  className="h-11 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm sm:h-9"
                  value={reminder.minutesBefore}
                  onChange={(event) => setReminder(index, { minutesBefore: Number(event.target.value) })}
                  data-testid={`appointment-reminder-${index}-minutes`}
                >
                  {[...new Set([...REMINDER_PRESETS, reminder.minutesBefore])].sort((a, b) => a - b).map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {reminderLabel(minutes)}
                    </option>
                  ))}
                </select>
                <label className="flex min-h-11 items-center gap-1.5 text-sm sm:min-h-9">
                  <Checkbox checked={reminder.inApp} onCheckedChange={(next) => setReminder(index, { inApp: next === true })} data-testid={`appointment-reminder-${index}-in-app`} />
                  {t('inApp')}
                </label>
                <label className="flex min-h-11 items-center gap-1.5 text-sm sm:min-h-9">
                  <Checkbox checked={reminder.email} onCheckedChange={(next) => setReminder(index, { email: next === true })} data-testid={`appointment-reminder-${index}-email`} />
                  {t('email')}
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-9"
                  aria-label={t('removeReminder')}
                  onClick={() => setState((prev) => ({ ...prev, reminders: prev.reminders.filter((_, position) => position !== index) }))}
                >
                  <XIcon className="size-4" aria-hidden />
                </Button>
                {fieldError(`reminders.${index}`)}
              </div>
            ))}
            {state.reminders.length < 5 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                onClick={() => setState((prev) => ({ ...prev, reminders: [...prev.reminders, { minutesBefore: 15, inApp: true, email: false }] }))}
                data-testid="appointment-add-reminder"
              >
                <PlusIcon className="size-4" aria-hidden />
                {t('addReminder')}
              </Button>
            ) : null}
          </fieldset>
        </fieldset>

        {!conflicts.length && busy.length ? (
          <div
            className={cn(
              'rounded-md border p-2 text-sm',
              reserving
                ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100'
                : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100'
            )}
            role={reserving ? 'alert' : 'status'}
            data-testid="appointment-busy"
          >
            <p className="font-semibold">{translate(locale, reserving ? 'planner.dialog.conflictsTitle' : 'agenda.ui.busyTitle')}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
              {busy.map((row, index) => (
                <li key={`${row.source}-${row.sourceId}-${index}`}>{formatConflict(row, locale)}</li>
              ))}
            </ul>
            {reserving ? null : <p className="mt-1 text-xs">{translate(locale, 'agenda.ui.busyHint')}</p>}
          </div>
        ) : null}
        {conflicts.length ? (
          <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100" role="alert" data-testid="appointment-conflicts">
            <p className="font-semibold">{translate(locale, 'planner.dialog.conflictsTitle')}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
              {conflicts.map((line, index) => (
                <li key={`${line}-${index}`}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
          {isEdit && !readOnly && canDelete ? (
            <Button type="button" variant="outline" className="min-h-11 text-destructive sm:min-h-9" onClick={() => setConfirmDelete(true)} data-testid="appointment-delete">
              <Trash2Icon className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            {garage && isEdit && canCreateOrders && eventMeta?.clientId && !eventMeta?.projectId ? (
              <Button type="button" variant="secondary" className="min-h-11 sm:min-h-9" onClick={() => void createRepairOrder()} disabled={creatingOrder} data-testid="appointment-create-repair-order">
                {creatingOrder ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <WrenchIcon className="size-4" aria-hidden />}
                {tg('createRepairOrder')}
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} data-testid="appointment-cancel">
              {t('cancel')}
            </Button>
            {!readOnly ? (
              <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving || (reserving && busy.length > 0)} data-testid="appointment-submit">
                {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {isEdit ? t('save') : t('create')}
              </Button>
            ) : null}
          </div>
        </div>
      </form>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="appointment-delete-confirm">
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ResponsivePanel>
  );
}
