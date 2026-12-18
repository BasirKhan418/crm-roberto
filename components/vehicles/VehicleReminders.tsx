'use client';

import { useState } from 'react';

import { BellRingIcon, CheckIcon, Loader2Icon, MailCheckIcon, MailIcon, PencilIcon, PlusIcon, RepeatIcon, RotateCcwIcon, Trash2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ReminderDueBadge } from '@/components/vehicles/ReminderDueBadge';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useMaintenancePresets, type MaintenancePresetItem, type VehicleItem, type VehicleReminderItem } from '@/hooks/useVehicles';
import { BUSINESS_TIME_ZONE, formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { addMonths, formatMileage, VEHICLE_REMINDER_KIND_ORDER } from '@/lib/vehicles/format';
import { cn } from '@/lib/utils';

type FormState = {
  kind: string;
  label: string;
  dueDate: string;
  dueMileageKm: string;
  intervalMonths: string;
  intervalKm: string;
  leadDays: string;
  notifyCustomer: boolean;
  notes: string;
};

/**
 * A new reminder: no interval is assumed (automotive requirements §13). When the garage set one for the type in
 * Settings → Maintenance, it is filled in and the form says so; the user confirms it by saving.
 */
/** Today in Luxembourg as a UTC midnight, so the due date never slips a day in the viewer's time zone. */
function businessToday(): Date {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date())
    .split('-')
    .map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function defaultState(kind: string, presets: ReadonlyArray<MaintenancePresetItem>, currentMileageKm: number | null = null): FormState {
  const preset = presets.find((item) => item.kind === kind);
  const str = (value: number | null | undefined) => (value == null ? '' : String(value));
  // With a kilometre interval and a known odometer, the first mileage due point follows from them ("whichever first").
  const dueKm = preset?.intervalKm && currentMileageKm != null ? currentMileageKm + preset.intervalKm : null;
  return {
    kind,
    label: '',
    dueDate: addMonths(businessToday(), preset?.intervalMonths ?? 12).toISOString().slice(0, 10),
    dueMileageKm: str(dueKm),
    intervalMonths: str(preset?.intervalMonths),
    intervalKm: str(preset?.intervalKm),
    leadDays: str(preset?.leadDays ?? 14),
    notifyCustomer: preset?.notifyCustomer ?? false,
    notes: '',
  };
}

function fromReminder(reminder: VehicleReminderItem): FormState {
  const str = (value: number | null) => (value == null ? '' : String(value));
  return {
    kind: reminder.kind,
    label: reminder.label ?? '',
    dueDate: reminder.dueDate.slice(0, 10),
    dueMileageKm: str(reminder.dueMileageKm),
    intervalMonths: str(reminder.intervalMonths),
    intervalKm: str(reminder.intervalKm),
    leadDays: String(reminder.leadDays ?? 14),
    notifyCustomer: reminder.notifyCustomer,
    notes: reminder.notes ?? '',
  };
}

const numberOrNull = (value: string) => (value.trim() === '' ? null : Number(value));

/**
 * Garage sector: maintenance reminders of one vehicle (servicing, technical inspection, tyres). Completing a
 * recurring reminder creates the next one (server side); the bell notifies the workshop `leadDays` before the due
 * date and, if asked, the customer gets one email.
 */
export function VehicleReminders({ vehicle, reminders, canEdit, onChanged }: { vehicle: VehicleItem; reminders: VehicleReminderItem[]; canEdit: boolean; onChanged: () => Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `vehicles.reminders.${key}`, vars);
  const [form, setForm] = useState<{
    reminder: VehicleReminderItem | null;
  } | null>(null);
  const [completing, setCompleting] = useState<VehicleReminderItem | null>(null);
  const [deleting, setDeleting] = useState<VehicleReminderItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const open = reminders.filter((reminder) => reminder.status === 'open').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const closed = reminders.filter((reminder) => reminder.status !== 'open').sort((a, b) => b.dueDate.localeCompare(a.dueDate));

  async function act(reminder: VehicleReminderItem, action: 'cancel' | 'reopen') {
    setBusyId(reminder._id);
    const result = await sendBusinessRequest(`/api/vehicles/${vehicle._id}/reminders/${reminder._id}`, 'PATCH', { action });
    setBusyId(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('saved'));
    await onChanged();
  }

  async function remove() {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    const result = await sendBusinessRequest(`/api/vehicles/${vehicle._id}/reminders/${target._id}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    await onChanged();
  }

  const every = (reminder: VehicleReminderItem) => {
    const parts = [reminder.intervalMonths ? t('months', { count: reminder.intervalMonths }) : null, reminder.intervalKm ? formatMileage(reminder.intervalKm, locale) : null].filter(Boolean);
    return parts.length > 0 ? t('every', { interval: parts.join(' / ') }) : null;
  };

  const row = (reminder: VehicleReminderItem) => {
    const isOpen = reminder.status === 'open';
    const busy = busyId === reminder._id;
    return (
      <li key={reminder._id} className={cn('flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-center', !isOpen && 'opacity-75')} data-testid={`reminder-${reminder._id}`}>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{t(`kinds.${reminder.kind}`)}</span>
            {reminder.label ? <span className="text-sm text-muted-foreground">· {reminder.label}</span> : null}
            {isOpen ? <ReminderDueBadge dueDate={reminder.dueDate} /> : <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{t(`statuses.${reminder.status}`)}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {!isOpen ? <span>{formatDay(locale, reminder.completedAt ?? reminder.dueDate)}</span> : null}
            {reminder.dueMileageKm ? <span>{`${t('dueMileage')}: ${formatMileage(reminder.dueMileageKm, locale)}`}</span> : null}
            {reminder.completedMileageKm ? <span>{`${t('completedMileage')}: ${formatMileage(reminder.completedMileageKm, locale)}`}</span> : null}
            {every(reminder) ? (
              <span className="inline-flex items-center gap-1">
                <RepeatIcon className="size-3" aria-hidden />
                {every(reminder)}
              </span>
            ) : null}
            {reminder.companyNotifiedAt ? (
              <span className="inline-flex items-center gap-1">
                <BellRingIcon className="size-3" aria-hidden />
                {formatDay(locale, reminder.companyNotifiedAt)}
              </span>
            ) : null}
            {reminder.customerNotifiedAt ? (
              <span className="inline-flex items-center gap-1">
                <MailCheckIcon className="size-3" aria-hidden />
                {t('customerNotified')}
              </span>
            ) : isOpen && reminder.notifyCustomer ? (
              // Garage report 18 Dec 2026 (RG18): the line says the customer will be e-mailed.
              <span className="inline-flex items-center gap-1 text-foreground/80" data-testid={`reminder-customer-email-${reminder._id}`}>
                <MailIcon className="size-3" aria-hidden />
                {t('customerWillBeEmailed', { days: reminder.leadDays })}
              </span>
            ) : null}
          </div>
          {reminder.notes ? <p className="text-xs whitespace-pre-line text-muted-foreground">{reminder.notes}</p> : null}
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-1.5">
            {isOpen ? (
              <>
                <Button type="button" size="sm" className="min-h-9" disabled={busy} onClick={() => setCompleting(reminder)} data-testid={`reminder-complete-${reminder._id}`}>
                  <CheckIcon className="size-4" aria-hidden />
                  {t('complete')}
                </Button>
                <Button type="button" variant="outline" size="icon-sm" disabled={busy} onClick={() => setForm({ reminder })} aria-label={t('edit')} title={t('edit')}>
                  <PencilIcon className="size-3.5" aria-hidden />
                </Button>
                <Button type="button" variant="outline" size="icon-sm" disabled={busy} onClick={() => act(reminder, 'cancel')} aria-label={t('cancel')} title={t('cancel')}>
                  <XIcon className="size-3.5" aria-hidden />
                </Button>
              </>
            ) : (
              <Button type="button" variant="outline" size="sm" className="min-h-9" disabled={busy} onClick={() => act(reminder, 'reopen')}>
                <RotateCcwIcon className="size-4" aria-hidden />
                {t('reopen')}
              </Button>
            )}
            <Button type="button" variant="ghost" size="icon-sm" disabled={busy} onClick={() => setDeleting(reminder)} aria-label={t('delete')} title={t('delete')}>
              <Trash2Icon className="size-3.5 text-muted-foreground" aria-hidden />
            </Button>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <section className="space-y-3" aria-labelledby="vehicle-reminders-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="vehicle-reminders-title" className="text-base font-semibold">
          {t('title')}
        </h2>
        {canEdit ? (
          <Button type="button" size="sm" className="min-h-9" onClick={() => setForm({ reminder: null })} data-testid="reminder-add">
            <PlusIcon className="size-4" aria-hidden />
            {t('add')}
          </Button>
        ) : null}
      </div>
      {reminders.length === 0 ? <EmptyState message={t('empty')} /> : null}
      {open.length > 0 ? <ul className="space-y-2">{open.map(row)}</ul> : null}
      {closed.length > 0 ? <ul className="space-y-2">{closed.map(row)}</ul> : null}

      <ReminderFormDialog vehicleId={vehicle._id} currentMileageKm={vehicle.mileageKm ?? null} state={form} onClose={() => setForm(null)} onSaved={onChanged} />
      <CompleteDialog vehicle={vehicle} reminder={completing} onClose={() => setCompleting(null)} onSaved={onChanged} />
      <Dialog open={Boolean(deleting)} onOpenChange={(value) => (!value ? setDeleting(null) : undefined)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('delete')}</DialogTitle>
            <DialogDescription>{t('deleteConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
              {translate(locale, 'vehicles.actions.cancel')}
            </Button>
            <Button type="button" variant="destructive" onClick={remove} data-testid="reminder-delete-confirm">
              {t('delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ReminderFormDialog({ vehicleId, currentMileageKm, state, onClose, onSaved }: { vehicleId: string; currentMileageKm: number | null; state: { reminder: VehicleReminderItem | null } | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `vehicles.reminders.${key}`);
  return (
    <Dialog open={Boolean(state)} onOpenChange={(value) => (!value ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="reminder-form">
        <DialogHeader>
          <DialogTitle>{t(state?.reminder ? 'edit' : 'add')}</DialogTitle>
          <DialogDescription>{t('recurringHint')}</DialogDescription>
        </DialogHeader>
        {/* The content unmounts when closed: each opening starts from the reminder (or the defaults). */}
        {state ? <ReminderFormBody vehicleId={vehicleId} currentMileageKm={currentMileageKm} editing={state.reminder} onClose={onClose} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ReminderFormBody({ vehicleId, currentMileageKm, editing, onClose, onSaved }: { vehicleId: string; currentMileageKm: number | null; editing: VehicleReminderItem | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `vehicles.reminders.${key}`);
  const { presets } = useMaintenancePresets(!editing);
  const [form, setForm] = useState<FormState>(() => (editing ? fromReminder(editing) : defaultState('service', [])));
  // The presets arrive after the first render: fill them in once, unless the user already changed the form.
  const [presetsApplied, setPresetsApplied] = useState(false);
  const [touched, setTouched] = useState(false);
  if (!editing && presets && !presetsApplied) {
    setPresetsApplied(true);
    if (!touched) setForm((current) => defaultState(current.kind, presets, currentMileageKm));
  }
  const presetFor = (kind: string) => (editing ? undefined : presets?.find((item) => item.kind === kind));
  const usedPreset = presetFor(form.kind);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setTouched(true);
    setForm((current) => ({ ...current, [key]: value }));
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.dueDate) {
      setErrors({
        dueDate: translate(locale, 'vehicles.validation.dueDateRequired'),
      });
      return;
    }
    const body = {
      kind: form.kind,
      label: form.label.trim() || null,
      dueDate: form.dueDate,
      dueMileageKm: numberOrNull(form.dueMileageKm),
      intervalMonths: numberOrNull(form.intervalMonths),
      intervalKm: numberOrNull(form.intervalKm),
      leadDays: numberOrNull(form.leadDays),
      notifyCustomer: form.notifyCustomer,
      notes: form.notes.trim() || null,
    };
    setPending(true);
    const result = editing
      ? await sendBusinessRequest(`/api/vehicles/${vehicleId}/reminders/${editing._id}`, 'PATCH', body)
      : await sendBusinessRequest(`/api/vehicles/${vehicleId}/reminders`, 'POST', body);
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('saved'));
    onClose();
    await onSaved();
  }

  const error = (key: string) => (errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null);

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="reminder-kind">{t('kind')}</Label>
          <select
            id="reminder-kind"
            className={nativeSelectClass}
            value={form.kind}
            onChange={(event) => {
              const kind = event.target.value;
              setTouched(true);
              // A new reminder takes the garage's interval for the type (or none); an edited one keeps its own.
              setForm((current) => (editing ? { ...current, kind } : { ...defaultState(kind, presets ?? [], currentMileageKm), label: current.label, notes: current.notes }));
            }}
            data-testid="reminder-kind"
          >
            {VEHICLE_REMINDER_KIND_ORDER.map((kind) => (
              <option key={kind} value={kind}>
                {t(`kinds.${kind}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-label">{t('label')}</Label>
          <Input id="reminder-label" value={form.label} maxLength={120} placeholder={t('labelPlaceholder')} onChange={(event) => set('label', event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-dueDate">{t('dueDate')} *</Label>
          <Input id="reminder-dueDate" type="date" value={form.dueDate} onChange={(event) => set('dueDate', event.target.value)} data-testid="reminder-due-date" />
          {error('dueDate')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-dueMileage">{t('dueMileage')}</Label>
          <Input id="reminder-dueMileage" type="number" inputMode="numeric" min={0} value={form.dueMileageKm} onChange={(event) => set('dueMileageKm', event.target.value)} />
          {error('dueMileageKm')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-intervalMonths">{t('intervalMonths')}</Label>
          <Input
            id="reminder-intervalMonths"
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            value={form.intervalMonths}
            onChange={(event) => set('intervalMonths', event.target.value)}
            data-testid="reminder-interval-months"
          />
          {error('intervalMonths')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-intervalKm">{t('intervalKm')}</Label>
          <Input id="reminder-intervalKm" type="number" inputMode="numeric" min={100} step={1000} value={form.intervalKm} onChange={(event) => set('intervalKm', event.target.value)} />
          {error('intervalKm')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-leadDays">{t('leadDays')}</Label>
          <Input id="reminder-leadDays" type="number" inputMode="numeric" min={0} max={90} value={form.leadDays} onChange={(event) => set('leadDays', event.target.value)} />
          {error('leadDays')}
        </div>
      </div>
      {usedPreset ? (
        <p className="text-xs text-muted-foreground" data-testid="reminder-preset-applied">
          {t('presetApplied')}
        </p>
      ) : null}
      {form.dueMileageKm.trim() !== '' ? <p className="text-xs text-muted-foreground">{t('whicheverFirst')}</p> : null}
      <div className="flex items-start gap-2 rounded-lg border p-3">
        <Checkbox id="reminder-notifyCustomer" checked={form.notifyCustomer} onCheckedChange={(value) => set('notifyCustomer', value === true)} data-testid="reminder-notify-customer" />
        <div className="space-y-0.5">
          <Label htmlFor="reminder-notifyCustomer">{t('notifyCustomer')}</Label>
          <p className="text-xs text-muted-foreground">{t('notifyCustomerHint')}</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="reminder-notes">{t('notes')}</Label>
        <Textarea id="reminder-notes" rows={2} maxLength={1000} value={form.notes} onChange={(event) => set('notes', event.target.value)} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {translate(locale, 'vehicles.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending} data-testid="reminder-save">
          {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {translate(locale, 'vehicles.actions.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CompleteDialog({ vehicle, reminder, onClose, onSaved }: { vehicle: VehicleItem; reminder: VehicleReminderItem | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `vehicles.reminders.${key}`, vars);
  return (
    <Dialog open={Boolean(reminder)} onOpenChange={(value) => (!value ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-sm" data-testid="reminder-complete-dialog">
        <DialogHeader>
          <DialogTitle>{t('completeTitle')}</DialogTitle>
          <DialogDescription>{reminder ? `${t(`kinds.${reminder.kind}`)} · ${vehicle.plate}` : ''}</DialogDescription>
        </DialogHeader>
        {reminder ? <CompleteBody vehicle={vehicle} reminder={reminder} onClose={onClose} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function CompleteBody({ vehicle, reminder, onClose, onSaved }: { vehicle: VehicleItem; reminder: VehicleReminderItem; onClose: () => void; onSaved: () => Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `vehicles.reminders.${key}`, vars);
  const [mileage, setMileage] = useState(() => (vehicle.mileageKm != null ? String(vehicle.mileageKm) : ''));
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!reminder) return;
    setPending(true);
    const result = await sendBusinessRequest<{
      next: VehicleReminderItem | null;
    }>(`/api/vehicles/${vehicle._id}/reminders/${reminder._id}`, 'PATCH', {
      action: 'complete',
      completedMileageKm: numberOrNull(mileage),
    });
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(
      result.data.next
        ? t('nextCreated', {
            date: formatDay(locale, result.data.next.dueDate),
          })
        : t('completed'),
    );
    onClose();
    await onSaved();
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="reminder-completedMileage">{t('completedMileage')}</Label>
        <Input id="reminder-completedMileage" type="number" inputMode="numeric" min={0} value={mileage} onChange={(event) => setMileage(event.target.value)} data-testid="reminder-completed-mileage" />
      </div>
      {reminder && (reminder.intervalMonths || reminder.intervalKm) ? <p className="text-xs text-muted-foreground">{t('recurringHint')}</p> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {translate(locale, 'vehicles.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending} data-testid="reminder-complete-confirm">
          {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <CheckIcon className="size-4" aria-hidden />}
          {t('complete')}
        </Button>
      </DialogFooter>
    </form>
  );
}
