'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { REMINDER_PRESETS } from '@/components/calendar/AppointmentForm';
import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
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
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { CalendarFeedItem } from '@/hooks/useCalendar';
import type { TeamItem } from '@/hooks/usePlanningSettings';
import { zonedDay, zonedTime, zonedWallTimeToUtc } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import {
  INTERNAL_CATEGORY_DEFAULTS,
  INTERNAL_EVENT_CATEGORIES,
  INTERNAL_EVENT_VISIBILITIES,
  RECURRENCE_FREQUENCIES,
  isBuiltInCategory,
  type CustomInternalCategory,
  type InternalEventVisibility,
} from '@/lib/planning/resources';

type Reminder = { minutesBefore: number; inApp: boolean; email: boolean };
type Frequency = (typeof RECURRENCE_FREQUENCIES)[number] | 'none';

type State = {
  title: string;
  category: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
  description: string;
  attendeeUserIds: string[];
  teamIds: string[];
  allStaff: boolean;
  visibility: InternalEventVisibility;
  blocksAvailability: boolean;
  frequency: Frequency;
  interval: number;
  until: string;
  reminders: Reminder[];
};

export type InternalEventDraft = { day: string; time: string | null };

type EventMeta = {
  description?: string | null;
  location?: string | null;
  attendeeUserIds?: string[];
  reminders?: Array<{ minutesBefore: number; channels: string[] }>;
  category?: string;
  teamIds?: string[];
  allStaff?: boolean;
  visibility?: InternalEventVisibility;
  blocksAvailability?: boolean;
  recurrence?: { frequency: Frequency; interval: number; until: string | null } | null;
  seriesStart?: string;
  seriesEnd?: string;
};

const pad = (value: number) => String(value).padStart(2, '0');
const plusOneHour = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return `${pad(Math.min(23, hour + 1))}:${pad(minute)}`;
};

function initialState(item: CalendarFeedItem | null, draft: InternalEventDraft | null): State {
  if (item?.event) {
    const event = item.event as EventMeta;
    // A repeat is edited through its series: the first occurrence's dates.
    const startIso = event.seriesStart ?? item.start;
    const endIso = event.seriesEnd ?? item.end;
    const start = new Date(startIso);
    const end = new Date(endIso);
    return {
      title: item.title,
      category: event.category ?? 'other',
      allDay: item.allDay,
      startDate: item.allDay ? startIso.slice(0, 10) : zonedDay(start),
      startTime: item.allDay ? '09:00' : zonedTime(start),
      endDate: item.allDay ? endIso.slice(0, 10) : zonedDay(end),
      endTime: item.allDay ? '10:00' : zonedTime(end),
      location: event.location ?? '',
      description: event.description ?? '',
      attendeeUserIds: [...(event.attendeeUserIds ?? [])],
      teamIds: [...(event.teamIds ?? [])],
      allStaff: Boolean(event.allStaff),
      visibility: event.visibility ?? 'company',
      blocksAvailability: Boolean(event.blocksAvailability),
      frequency: event.recurrence?.frequency ?? 'none',
      interval: event.recurrence?.interval ?? 1,
      until: event.recurrence?.until ?? '',
      reminders: (event.reminders ?? []).map((reminder) => ({ minutesBefore: reminder.minutesBefore, inApp: reminder.channels.includes('in_app'), email: reminder.channels.includes('email') })),
    };
  }
  const day = draft?.day ?? new Date().toISOString().slice(0, 10);
  const time = draft?.time ?? '09:00';
  const defaults = INTERNAL_CATEGORY_DEFAULTS.meeting;
  return {
    title: '',
    category: 'meeting',
    allDay: defaults.allDay,
    startDate: day,
    startTime: time,
    endDate: day,
    endTime: plusOneHour(time),
    location: '',
    description: '',
    attendeeUserIds: [],
    teamIds: [],
    allStaff: defaults.allStaff,
    visibility: 'company',
    blocksAvailability: defaults.blocks,
    frequency: 'none',
    interval: 1,
    until: '',
    reminders: [],
  };
}

/**
 * Universal Planning spec (18 Dec 2026) §3: create / edit an internal event (no client, no project). Participants are
 * people, teams or all staff; "blocks availability" makes them unavailable in Planning; repeats are stored once and
 * expanded when read. Times are Europe/Luxembourg.
 */
export function InternalEventForm({
  open,
  onOpenChange,
  item,
  draft,
  users,
  teams,
  customCategories,
  canEdit,
  canDelete,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: CalendarFeedItem | null;
  draft: InternalEventDraft | null;
  users: Array<{ _id: string; name: string }> | null;
  teams: TeamItem[] | null;
  customCategories: CustomInternalCategory[];
  canEdit: boolean;
  canDelete: boolean;
  onSaved: () => Promise<unknown> | void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `agenda.ui.form.${key}`, vars);
  const [state, setState] = useState<State>(() => initialState(item, draft));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isEdit = Boolean(item);
  const readOnly = isEdit && (!canEdit || Boolean(item?.readOnly));
  const set = <K extends keyof State>(key: K, value: State[K]) => setState((prev) => ({ ...prev, [key]: value }));
  const setReminder = (index: number, patch: Partial<Reminder>) =>
    setState((prev) => ({ ...prev, reminders: prev.reminders.map((reminder, position) => (position === index ? { ...reminder, ...patch } : reminder)) }));

  const categoryLabel = (key: string) => (isBuiltInCategory(key) ? translate(locale, `agenda.ui.categories.${key}`) : (customCategories.find((row) => row.key === key)?.label ?? key));

  /** A new category brings its defaults (blocks, all staff, all day, visibility); the user can still change them. */
  function chooseCategory(category: string) {
    setState((prev) => {
      if (isEdit) return { ...prev, category };
      if (isBuiltInCategory(category)) {
        const defaults = INTERNAL_CATEGORY_DEFAULTS[category];
        return { ...prev, category, blocksAvailability: defaults.blocks, allStaff: defaults.allStaff, allDay: defaults.allDay };
      }
      const custom = customCategories.find((row) => row.key === category);
      return { ...prev, category, blocksAvailability: custom?.blocks ?? prev.blocksAvailability, visibility: custom?.visibility ?? prev.visibility };
    });
  }

  function instants() {
    if (state.allDay) return { start: `${state.startDate}T00:00:00.000Z`, end: `${state.endDate || state.startDate}T00:00:00.000Z` };
    return {
      start: zonedWallTimeToUtc(state.startDate, state.startTime || '00:00').toISOString(),
      end: zonedWallTimeToUtc(state.endDate || state.startDate, state.endTime || state.startTime || '00:00').toISOString(),
    };
  }

  function validate(): Record<string, string> {
    const out: Record<string, string> = {};
    if (!state.title.trim()) out.title = t('titleRequired');
    if (!state.startDate) out.start = translate(locale, 'calendar.validation.invalidDate');
    else {
      const { start, end } = instants();
      if (new Date(end).getTime() < new Date(start).getTime()) out.end = t('endBeforeStart');
    }
    if (state.frequency !== 'none' && state.until && state.until < state.startDate) out.recurrence = translate(locale, 'agenda.validation.untilBeforeStart');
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
      category: state.category,
      allDay: state.allDay,
      start,
      end,
      location: state.location,
      description: state.description,
      teamIds: state.allStaff ? [] : state.teamIds,
      allStaff: state.allStaff,
      visibility: state.visibility,
      blocksAvailability: state.blocksAvailability,
      recurrence: state.frequency === 'none' ? null : { frequency: state.frequency, interval: state.interval, until: state.until || null },
      reminders: state.reminders.map((reminder) => ({ minutesBefore: reminder.minutesBefore, channels: [...(reminder.inApp ? ['in_app'] : []), ...(reminder.email ? ['email'] : [])] })),
    };
    if (!isEdit) {
      body.scope = 'internal';
      body.type = 'meeting';
    }
    if (users) body.attendeeUserIds = state.allStaff ? [] : state.attendeeUserIds;
    const result = await sendBusinessRequest(isEdit ? `/api/calendar/${item!.recordId}` : '/api/calendar', isEdit ? 'PATCH' : 'POST', body);
    setSaving(false);
    if (!result.ok) {
      const mapped: Record<string, string> = {};
      for (const [field, message] of Object.entries(apiFieldErrors(locale, result.errors))) {
        mapped[field.startsWith('reminders.') ? field.split('.').slice(0, 2).join('.') : field.split('.')[0]] = message;
      }
      setErrors(mapped);
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(isEdit ? t('saved') : t('created'));
    await onSaved();
    onOpenChange(false);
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
      <p className="text-xs text-destructive" id={`internal-${key.replace('.', '-')}-error`} role="alert">
        {errors[key]}
      </p>
    ) : null;
  const reminderLabel = (minutes: number) =>
    (REMINDER_PRESETS as readonly number[]).includes(minutes) ? translate(locale, `calendar.ui.reminderOptions.${minutes}`) : translate(locale, 'calendar.ui.reminderOptions.custom', { count: minutes });
  const selectClass = 'h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9';

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={isEdit ? t('editTitle') : t('newTitle')} testId="internal-event-form">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        {readOnly ? (
          <p className="rounded-md border bg-muted/40 p-2 text-sm text-muted-foreground" data-testid="internal-readonly">
            {t('readOnlyNote')}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{t('noClientNeeded')}</p>
        )}
        <fieldset disabled={readOnly || saving} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="internal-title">{t('title')}</Label>
            <Input
              id="internal-title"
              value={state.title}
              maxLength={200}
              onChange={(event) => set('title', event.target.value)}
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? 'internal-title-error' : undefined}
              data-testid="internal-title"
            />
            {fieldError('title')}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="internal-category">{t('category')}</Label>
              <select id="internal-category" className={selectClass} value={state.category} onChange={(event) => chooseCategory(event.target.value)} data-testid="internal-category">
                {INTERNAL_EVENT_CATEGORIES.map((key) => (
                  <option key={key} value={key}>
                    {categoryLabel(key)}
                  </option>
                ))}
                {customCategories.map((row) => (
                  <option key={row.key} value={row.key}>
                    {row.label}
                  </option>
                ))}
                {!isBuiltInCategory(state.category) && !customCategories.some((row) => row.key === state.category) ? <option value={state.category}>{state.category}</option> : null}
              </select>
              {fieldError('category')}
            </div>
            <label className="flex min-h-11 items-center gap-2 self-end text-sm sm:min-h-9">
              <Checkbox checked={state.allDay} onCheckedChange={(next) => set('allDay', next === true)} data-testid="internal-all-day" />
              {t('allDay')}
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="internal-start-date">{t('startDate')}</Label>
              <Input
                id="internal-start-date"
                type="date"
                value={state.startDate}
                onChange={(event) => setState((prev) => ({ ...prev, startDate: event.target.value, endDate: prev.endDate < event.target.value ? event.target.value : prev.endDate }))}
                data-testid="internal-start-date"
              />
              {fieldError('start')}
            </div>
            {!state.allDay ? (
              <div className="space-y-1.5">
                <Label htmlFor="internal-start-time">{t('startTime')}</Label>
                <Input id="internal-start-time" type="time" step={300} value={state.startTime} onChange={(event) => set('startTime', event.target.value)} data-testid="internal-start-time" />
              </div>
            ) : (
              <div />
            )}
            <div className="space-y-1.5">
              <Label htmlFor="internal-end-date">{t('endDate')}</Label>
              <Input id="internal-end-date" type="date" value={state.endDate} onChange={(event) => set('endDate', event.target.value)} data-testid="internal-end-date" />
              {fieldError('end')}
            </div>
            {!state.allDay ? (
              <div className="space-y-1.5">
                <Label htmlFor="internal-end-time">{t('endTime')}</Label>
                <Input id="internal-end-time" type="time" step={300} value={state.endTime} onChange={(event) => set('endTime', event.target.value)} data-testid="internal-end-time" />
              </div>
            ) : null}
          </div>

          <fieldset className="space-y-2 rounded-md border p-3" data-testid="internal-participants">
            <legend className="px-1 text-sm font-medium">{t('participants')}</legend>
            <label className="flex min-h-11 items-start gap-2 text-sm sm:min-h-9">
              <Checkbox className="mt-0.5" checked={state.allStaff} onCheckedChange={(next) => set('allStaff', next === true)} data-testid="internal-all-staff" />
              <span>
                <span className="font-medium">{t('allStaff')}</span>
                <span className="block text-xs text-muted-foreground">{t('allStaffHint')}</span>
              </span>
            </label>
            {!state.allStaff ? (
              <>
                <p className="text-xs font-medium text-muted-foreground">{t('teams')}</p>
                {teams && teams.length > 0 ? (
                  <div className="grid gap-1 sm:grid-cols-2">
                    {teams.map((team) => (
                      <label key={team._id} className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted/50 sm:min-h-9">
                        <Checkbox
                          checked={state.teamIds.includes(team._id)}
                          data-testid={`internal-team-${team._id}`}
                          onCheckedChange={(next) => set('teamIds', next ? [...state.teamIds, team._id] : state.teamIds.filter((id) => id !== team._id))}
                        />
                        <span className="truncate">{team.name}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{t('noTeams')}</p>
                )}
                {users ? (
                  <>
                    <p className="text-xs font-medium text-muted-foreground">{t('people')}</p>
                    <div className="grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
                      {users.map((user) => (
                        <label key={user._id} className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted/50 sm:min-h-9">
                          <Checkbox
                            checked={state.attendeeUserIds.includes(user._id)}
                            data-testid={`internal-attendee-${user._id}`}
                            onCheckedChange={(next) => set('attendeeUserIds', next ? [...state.attendeeUserIds, user._id] : state.attendeeUserIds.filter((id) => id !== user._id))}
                          />
                          <span className="truncate">{user.name}</span>
                        </label>
                      ))}
                    </div>
                  </>
                ) : null}
              </>
            ) : null}
            {fieldError('attendeeUserIds')}
            {fieldError('teamIds')}
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="internal-location">{t('location')}</Label>
            <Input id="internal-location" value={state.location} maxLength={300} onChange={(event) => set('location', event.target.value)} data-testid="internal-location" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="internal-description">{t('notes')}</Label>
            <Textarea id="internal-description" value={state.description} maxLength={5000} rows={3} onChange={(event) => set('description', event.target.value)} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="internal-visibility">{t('visibility')}</Label>
              <select id="internal-visibility" className={selectClass} value={state.visibility} onChange={(event) => set('visibility', event.target.value as InternalEventVisibility)} data-testid="internal-visibility">
                {INTERNAL_EVENT_VISIBILITIES.map((value) => (
                  <option key={value} value={value}>
                    {t(`visibilityOptions.${value}`)}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex min-h-11 items-start gap-2 self-end text-sm sm:min-h-9">
              <Checkbox className="mt-0.5" checked={state.blocksAvailability} onCheckedChange={(next) => set('blocksAvailability', next === true)} data-testid="internal-blocks" />
              <span>
                <span className="font-medium">{t('blocks')}</span>
                <span className="block text-xs text-muted-foreground">{t('blocksHint')}</span>
              </span>
            </label>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('recurrence')}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <select aria-label={t('recurrence')} className={selectClass} value={state.frequency} onChange={(event) => set('frequency', event.target.value as Frequency)} data-testid="internal-frequency">
                {(['none', ...RECURRENCE_FREQUENCIES] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(`recurrenceOptions.${value}`)}
                  </option>
                ))}
              </select>
              {state.frequency !== 'none' ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    {t('interval')}
                    <NumberInput min={1} max={52} className="h-11 w-20 sm:h-9" value={state.interval} onValueChange={(next) => (next === null ? undefined : set('interval', next))} data-testid="internal-interval" />
                    {t(`intervalUnit.${state.frequency}`)}
                  </label>
                  <div className="space-y-1">
                    <Label htmlFor="internal-until" className="text-xs">
                      {t('until')}
                    </Label>
                    <Input id="internal-until" type="date" value={state.until} min={state.startDate} onChange={(event) => set('until', event.target.value)} data-testid="internal-until" />
                  </div>
                </>
              ) : null}
            </div>
            {isEdit && state.frequency !== 'none' ? <p className="text-xs text-muted-foreground">{t('repeatNote')}</p> : null}
            {fieldError('recurrence')}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('reminders')}</legend>
            {state.reminders.map((reminder, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2 rounded-md border p-2" data-testid={`internal-reminder-${index}`}>
                <select
                  aria-label={translate(locale, 'calendar.ui.form.reminderWhen')}
                  className="h-11 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm sm:h-9"
                  value={reminder.minutesBefore}
                  onChange={(event) => setReminder(index, { minutesBefore: Number(event.target.value) })}
                >
                  {[...new Set([...REMINDER_PRESETS, reminder.minutesBefore])].sort((a, b) => a - b).map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {reminderLabel(minutes)}
                    </option>
                  ))}
                </select>
                <label className="flex min-h-11 items-center gap-1.5 text-sm sm:min-h-9">
                  <Checkbox checked={reminder.inApp} onCheckedChange={(next) => setReminder(index, { inApp: next === true })} />
                  {translate(locale, 'calendar.ui.form.inApp')}
                </label>
                <label className="flex min-h-11 items-center gap-1.5 text-sm sm:min-h-9">
                  <Checkbox checked={reminder.email} onCheckedChange={(next) => setReminder(index, { email: next === true })} />
                  {translate(locale, 'calendar.ui.form.email')}
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-9"
                  aria-label={translate(locale, 'calendar.ui.form.removeReminder')}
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
                data-testid="internal-add-reminder"
              >
                <PlusIcon className="size-4" aria-hidden />
                {translate(locale, 'calendar.ui.form.addReminder')}
              </Button>
            ) : null}
          </fieldset>
        </fieldset>

        <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
          {isEdit && !readOnly && canDelete ? (
            <Button type="button" variant="outline" className="min-h-11 text-destructive sm:min-h-9" onClick={() => setConfirmDelete(true)} data-testid="internal-delete">
              <Trash2Icon className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} data-testid="internal-cancel">
              {t('cancel')}
            </Button>
            {!readOnly ? (
              <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="internal-submit">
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
            <AlertDialogAction onClick={() => void remove()} data-testid="internal-delete-confirm">
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ResponsivePanel>
  );
}
