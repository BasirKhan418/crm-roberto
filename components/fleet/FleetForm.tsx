'use client';

import { useState, type FormEvent } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { FleetItem } from '@/hooks/useCompanyFleet';
import { FLEET_CATEGORIES, FLEET_CATEGORY_KINDS, FLEET_STATUSES, isVehicleKind, type FleetStatus } from '@/lib/fleet/constants';
import { translate } from '@/lib/i18n/messages';
import type { PlanningDepartment } from '@/lib/planning/resources';

const selectClass = 'h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9';

type State = {
  name: string;
  kind: string;
  reference: string;
  brand: string;
  model: string;
  location: string;
  status: FleetStatus;
  departmentKey: string;
  assignedUserIds: string[];
  notes: string;
  /** Client spec 21 Dec 2026 §3.6: MOT (CT) and insurance dates of a vehicle (YYYY-MM-DD, "" = none). */
  inspectionDate: string;
  insuranceDate: string;
};

/** Fleet & equipment: create or edit a record (name, type, reference, brand / model, location, status, people, notes). */
export function FleetForm({
  open,
  onOpenChange,
  item,
  people,
  departments,
  locale,
  defaultKind = 'company_vehicle',
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: FleetItem | null;
  people: Array<{ id: string; name: string }>;
  departments: PlanningDepartment[];
  locale: 'en' | 'fr';
  defaultKind?: string;
  onSaved: (item: { _id: string }) => Promise<unknown> | void;
}) {
  const t = (key: string) => translate(locale, `fleet.form.${key}`);
  const [state, setState] = useState<State>(() => ({
    name: item?.name ?? '',
    kind: item?.kind ?? defaultKind,
    reference: item?.reference ?? '',
    brand: item?.brand ?? '',
    model: item?.model ?? '',
    location: item?.location ?? '',
    status: item?.status ?? 'available',
    departmentKey: item?.departmentKey ?? '',
    assignedUserIds: item?.assignedUserIds ?? [],
    notes: item?.notes ?? '',
    inspectionDate: item?.deadlines.find((row) => row.kind === 'inspection')?.dueDate?.slice(0, 10) ?? '',
    insuranceDate: item?.deadlines.find((row) => row.kind === 'insurance')?.dueDate?.slice(0, 10) ?? '',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof State>(key: K, value: State[K]) => setState((prev) => ({ ...prev, [key]: value }));

  // Client spec 21 Dec 2026 §1.1 (G1): closing the panel (or leaving the page) with changes asks first.
  const snapshot = useDirtySnapshot(state, open ? (item?._id ?? 'new') : null);
  const leaveGuard = useUnsavedChangesGuard({ isDirty: open && snapshot.dirty, onSave: () => save() });
  const requestOpenChange = (next: boolean) => (next ? onOpenChange(true) : leaveGuard.requestLeave(() => onOpenChange(false)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    await save();
  }

  /** The record's deadlines with the MOT / insurance dates of the form (the first one of each kind; others kept). */
  function vehicleDeadlines() {
    const rows: Array<{ _id?: string; kind: string; label: string | null; dueDate: string; leadDays: number; intervalMonths: number; notes: string | null }> = (item?.deadlines ?? []).map((row) => ({ _id: row._id, kind: row.kind, label: row.label, dueDate: row.dueDate.slice(0, 10), leadDays: row.leadDays, intervalMonths: row.intervalMonths, notes: row.notes }));
    for (const [kind, date] of [['inspection', state.inspectionDate], ['insurance', state.insuranceDate]] as const) {
      const index = rows.findIndex((row) => row.kind === kind);
      if (index >= 0 && !date) rows.splice(index, 1);
      else if (index >= 0) rows[index] = { ...rows[index], dueDate: date };
      else if (date) rows.push({ kind, label: null, dueDate: date, leadDays: 30, intervalMonths: 12, notes: null });
    }
    return rows;
  }

  async function save(): Promise<boolean> {
    if (!state.name.trim()) {
      setErrors({ name: translate(locale, 'garage.validation.nameRequired') });
      return false;
    }
    setSaving(true);
    const body = {
      name: state.name.trim(),
      kind: state.kind,
      reference: state.reference,
      brand: state.brand,
      model: state.model,
      location: state.location,
      status: state.status,
      departmentKey: state.departmentKey || null,
      assignedUserIds: state.assignedUserIds,
      notes: state.notes,
      ...(isVehicleKind(state.kind) ? { deadlines: vehicleDeadlines() } : {}),
    };
    const result = item
      ? await sendBusinessRequest<{ item: { _id: string } }>(`/api/workshop/resources/${item._id}`, 'PATCH', body)
      : await sendBusinessRequest<{ item: { _id: string } }>('/api/workshop/resources', 'POST', body);
    setSaving(false);
    if (!result.ok) {
      setErrors(Object.fromEntries(Object.entries(apiFieldErrors(locale, result.errors)).map(([field, message]) => [field.split('.')[0], message])));
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    toast.success(item ? t('saved') : t('created'));
    await onSaved(result.data.item);
    leaveGuard.allowLeave();
    onOpenChange(false);
    return true;
  }

  const error = (key: string) => (errors[key] ? <p className="text-xs text-destructive" role="alert">{errors[key]}</p> : null);

  return (
    <ResponsivePanel open={open} onOpenChange={requestOpenChange} title={item ? item.name : t('newTitle')} testId="fleet-form">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        <fieldset disabled={saving} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="fleet-name">{t('name')}</Label>
            <Input id="fleet-name" value={state.name} maxLength={80} placeholder={t('namePlaceholder')} onChange={(event) => set('name', event.target.value)} aria-invalid={Boolean(errors.name)} data-testid="fleet-name" />
            {error('name')}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fleet-kind">{t('kind')}</Label>
              <select id="fleet-kind" className={selectClass} value={state.kind} onChange={(event) => set('kind', event.target.value)} data-testid="fleet-kind">
                {FLEET_CATEGORIES.map((category) => (
                  <optgroup key={category} label={translate(locale, `fleet.categories.${category}`)}>
                    {FLEET_CATEGORY_KINDS[category].map((kind) => (
                      <option key={kind} value={kind}>
                        {translate(locale, `garage.resources.kinds.${kind}`)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fleet-status">{t('status')}</Label>
              <select id="fleet-status" className={selectClass} value={state.status} onChange={(event) => set('status', event.target.value as FleetStatus)} data-testid="fleet-status">
                {FLEET_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {translate(locale, `fleet.statuses.${status}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fleet-reference">{isVehicleKind(state.kind) ? translate(locale, 'fleetAssignment.vehicle.plate') : t('reference')}</Label>
              <Input id="fleet-reference" value={state.reference} maxLength={60} onChange={(event) => set('reference', event.target.value)} data-testid="fleet-reference" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fleet-location">{t('location')}</Label>
              <Input id="fleet-location" value={state.location} maxLength={120} placeholder={t('locationPlaceholder')} onChange={(event) => set('location', event.target.value)} data-testid="fleet-location" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fleet-brand">{t('brand')}</Label>
              <Input id="fleet-brand" value={state.brand} maxLength={60} onChange={(event) => set('brand', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fleet-model">{t('model')}</Label>
              <Input id="fleet-model" value={state.model} maxLength={60} onChange={(event) => set('model', event.target.value)} />
            </div>
            {isVehicleKind(state.kind) ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="fleet-inspection">{translate(locale, 'fleetAssignment.vehicle.inspection')}</Label>
                  <Input id="fleet-inspection" type="date" value={state.inspectionDate} onChange={(event) => set('inspectionDate', event.target.value)} data-testid="fleet-inspection" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fleet-insurance">{translate(locale, 'fleetAssignment.vehicle.insurance')}</Label>
                  <Input id="fleet-insurance" type="date" value={state.insuranceDate} onChange={(event) => set('insuranceDate', event.target.value)} data-testid="fleet-insurance" />
                </div>
                <p className="text-xs text-muted-foreground sm:col-span-2">{translate(locale, 'fleetAssignment.vehicle.datesHint')}</p>
              </>
            ) : null}
            {departments.length ? (
              <div className="space-y-1.5">
                <Label htmlFor="fleet-department">{t('department')}</Label>
                <select id="fleet-department" className={selectClass} value={state.departmentKey} onChange={(event) => set('departmentKey', event.target.value)}>
                  <option value="">{t('noDepartment')}</option>
                  {departments.map((row) => (
                    <option key={row.key} value={row.key}>
                      {row.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t('assigned')}</legend>
            <p className="text-xs text-muted-foreground">{t('assignedHint')}</p>
            <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-1 sm:grid-cols-2">
              {people.map((person) => (
                <label key={person.id} className="flex min-h-11 items-center gap-2 rounded px-1 text-sm hover:bg-muted/50 sm:min-h-8">
                  <Checkbox
                    checked={state.assignedUserIds.includes(person.id)}
                    onCheckedChange={(next) => set('assignedUserIds', next === true ? [...state.assignedUserIds, person.id] : state.assignedUserIds.filter((id) => id !== person.id))}
                    data-testid={`fleet-assigned-${person.id}`}
                  />
                  <span className="truncate">{person.name}</span>
                </label>
              ))}
            </div>
            {error('assignedUserIds')}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="fleet-notes">{t('notes')}</Label>
            <Textarea id="fleet-notes" rows={3} maxLength={500} value={state.notes} onChange={(event) => set('notes', event.target.value)} />
          </div>
        </fieldset>
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => requestOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="fleet-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {item ? t('save') : t('create')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
