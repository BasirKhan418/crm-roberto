'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { AlertTriangleIcon, ChevronRightIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { CustomFieldsSection, extractCustomFieldErrors, type CustomFieldErrors } from '@/components/custom-fields/CustomFieldsSection';
import { ContactSelect } from '@/components/contacts/ContactSelect';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { VehicleScanPanel, type ScanTarget } from '@/components/vehicles/VehicleScanPanel';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import type { ExistingVehicleItem, VehicleItem } from '@/hooks/useVehicles';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { normalizePlate, normalizeVin, VEHICLE_FUELS, VEHICLE_TRANSMISSIONS } from '@/lib/vehicles/format';

export const nativeSelectClass = 'h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60';

type FormState = {
  clientId: string;
  plate: string;
  registrationCountry: string;
  vin: string;
  make: string;
  model: string;
  version: string;
  manufactureYear: string;
  firstRegistration: string;
  fuel: string;
  engine: string;
  powerKw: string;
  transmission: string;
  colour: string;
  mileageKm: string;
  driverName: string;
  driverPhone: string;
  billingClientId: string;
  leasingCompanyId: string;
  insurerId: string;
  insurancePolicyNumber: string;
  nextInspectionDate: string;
  nextServiceDate: string;
  notes: string;
};

const emptyState = (clientId: string): FormState => ({
  clientId,
  plate: '',
  registrationCountry: 'LU',
  vin: '',
  make: '',
  model: '',
  version: '',
  manufactureYear: '',
  firstRegistration: '',
  fuel: '',
  engine: '',
  powerKw: '',
  transmission: '',
  colour: '',
  mileageKm: '',
  driverName: '',
  driverPhone: '',
  billingClientId: '',
  leasingCompanyId: '',
  insurerId: '',
  insurancePolicyNumber: '',
  nextInspectionDate: '',
  nextServiceDate: '',
  notes: '',
});

const text = (value: string | number | null | undefined) => (value == null ? '' : String(value));

function fromVehicle(vehicle: VehicleItem): FormState {
  return {
    clientId: vehicle.clientId,
    plate: vehicle.plate,
    registrationCountry: text(vehicle.registrationCountry),
    vin: text(vehicle.vin),
    make: text(vehicle.make),
    model: text(vehicle.model),
    version: text(vehicle.version),
    manufactureYear: text(vehicle.manufactureYear),
    firstRegistration: vehicle.firstRegistration ? vehicle.firstRegistration.slice(0, 10) : '',
    fuel: text(vehicle.fuel),
    engine: text(vehicle.engine),
    powerKw: text(vehicle.powerKw),
    transmission: text(vehicle.transmission),
    colour: text(vehicle.colour),
    mileageKm: text(vehicle.mileageKm),
    driverName: text(vehicle.driverName),
    driverPhone: text(vehicle.driverPhone),
    billingClientId: vehicle.billingClient?._id ?? '',
    leasingCompanyId: vehicle.leasingCompany?._id ?? '',
    insurerId: vehicle.insurer?._id ?? '',
    insurancePolicyNumber: text(vehicle.insurancePolicyNumber),
    nextInspectionDate: '',
    nextServiceDate: '',
    notes: text(vehicle.notes),
  };
}

const TECHNICAL: ReadonlyArray<keyof FormState> = ['fuel', 'engine', 'powerKw', 'transmission', 'colour', 'version', 'manufactureYear'];
const PEOPLE: ReadonlyArray<keyof FormState> = ['driverName', 'driverPhone', 'billingClientId', 'leasingCompanyId', 'insurerId', 'insurancePolicyNumber'];

/**
 * Garage sector: create or edit a customer vehicle (automotive requirements §3). With `clientId` the customer is fixed
 * (client page, document forms); without it a customer picker is shown (vehicles page). Only the plate is required;
 * the other sections fold away. A plate or VIN already registered is announced while typing, with a link to the
 * existing vehicle, so it is opened instead of duplicated.
 */
export function VehicleFormDialog({
  open,
  onOpenChange,
  vehicle,
  clientId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vehicle?: VehicleItem | null;
  clientId?: string | null;
  onSaved: (vehicle: VehicleItem) => void | Promise<void>;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `vehicles.${key}`);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="vehicle-form">
        <DialogHeader>
          <DialogTitle>{t(vehicle ? 'edit' : 'add')}</DialogTitle>
          <DialogDescription>{t('pageDescription')}</DialogDescription>
        </DialogHeader>
        {/* The content unmounts when closed: every opening starts from the vehicle (or an empty form). */}
        <VehicleFormBody vehicle={vehicle ?? null} clientId={clientId ?? null} onSaved={onSaved} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** A folding part of the form; open at first when it already holds something. */
function Section({ title, defaultOpen, children, testId }: { title: string; defaultOpen: boolean; children: React.ReactNode; testId: string }) {
  return (
    <details className="group rounded-xl border" open={defaultOpen || undefined} data-testid={testId}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
        {title}
      </summary>
      <div className="space-y-3 border-t px-3 py-3">{children}</div>
    </details>
  );
}

function VehicleFormBody({
  vehicle,
  clientId,
  onSaved,
  onClose,
}: {
  vehicle: VehicleItem | null;
  clientId: string | null;
  onSaved: (vehicle: VehicleItem) => void | Promise<void>;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `vehicles.${key}`, vars);
  const [form, setForm] = useState<FormState>(() => (vehicle ? fromVehicle(vehicle) : emptyState(clientId ?? '')));
  const [customFields, setCustomFields] = useState<CustomFieldValues>(() => (vehicle?.customFields ?? {}) as CustomFieldValues);
  const [customFieldErrors, setCustomFieldErrors] = useState<CustomFieldErrors | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [existing, setExisting] = useState<ExistingVehicleItem | null>(null);

  const set = (key: keyof FormState) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const editing = Boolean(vehicle);
  const fixedClient = editing || Boolean(clientId);

  // Duplicate check while typing (VIN first, then plate), 400 ms after the last key.
  const plateKey = normalizePlate(form.plate).plateKey;
  const vinKey = normalizeVin(form.vin) ?? '';
  const sameAsStored = Boolean(vehicle && plateKey === normalizePlate(vehicle.plate).plateKey && vinKey === (normalizeVin(vehicle.vin) ?? ''));
  const lookupActive = (plateKey.length >= 2 || vinKey.length >= 5) && !sameAsStored;
  const lookupSeq = useRef(0);
  useEffect(() => {
    const seq = ++lookupSeq.current;
    if (!lookupActive) return;
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams();
      if (plateKey.length >= 2) params.set('plate', plateKey);
      if (vinKey.length >= 5) params.set('vin', vinKey);
      if (vehicle) params.set('exceptId', vehicle._id);
      try {
        const result = await fetchJson<{ existing: ExistingVehicleItem | null }>(`/api/vehicles/lookup?${params.toString()}`);
        if (seq === lookupSeq.current) setExisting(result.existing);
      } catch {
        // The save checks again: a failed lookup only hides the early notice.
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [plateKey, vinKey, lookupActive, vehicle]);
  const shownExisting = lookupActive ? existing : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!form.plate.trim()) nextErrors.plate = t('validation.plateRequired');
    if (!fixedClient && !form.clientId) nextErrors.clientId = translate(locale, 'vehicles.errors.clientNotFound');
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const orNull = (value: string) => value.trim() || null;
    const numberOrNull = (value: string) => (value.trim() === '' ? null : Number(value));
    const body = {
      ...(editing ? {} : { clientId: form.clientId, nextInspectionDate: form.nextInspectionDate || null, nextServiceDate: form.nextServiceDate || null }),
      plate: form.plate.trim(),
      registrationCountry: orNull(form.registrationCountry),
      vin: orNull(form.vin),
      make: orNull(form.make),
      model: orNull(form.model),
      version: orNull(form.version),
      manufactureYear: numberOrNull(form.manufactureYear),
      firstRegistration: form.firstRegistration || null,
      fuel: form.fuel || null,
      engine: orNull(form.engine),
      powerKw: numberOrNull(form.powerKw),
      transmission: form.transmission || null,
      colour: orNull(form.colour),
      mileageKm: numberOrNull(form.mileageKm),
      driverName: orNull(form.driverName),
      driverPhone: orNull(form.driverPhone),
      billingClientId: form.billingClientId || null,
      leasingCompanyId: form.leasingCompanyId || null,
      insurerId: form.insurerId || null,
      insurancePolicyNumber: orNull(form.insurancePolicyNumber),
      notes: orNull(form.notes),
      customFields,
    };
    setPending(true);
    const result = await sendBusinessRequest<{ item: VehicleItem }>(editing ? `/api/vehicles/${vehicle!._id}` : '/api/vehicles', editing ? 'PATCH' : 'POST', body);
    setPending(false);
    if (!result.ok) {
      const found = (result.payload?.existing ?? null) as ExistingVehicleItem | null;
      if (result.status === 409 && found) setExisting(found);
      setErrors(apiFieldErrors(locale, result.errors));
      setCustomFieldErrors(extractCustomFieldErrors({ errors: result.errors }));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t(editing ? 'saved' : 'created'));
    await onSaved(result.data.item);
    onClose();
  }

  const field = (key: keyof FormState, label: string, input: React.ReactNode, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`vehicle-${key}`}>{label}</Label>
      {input}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null}
    </div>
  );
  const textInput = (key: keyof FormState, maxLength: number, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Input id={`vehicle-${key}`} value={form[key]} onChange={(event) => set(key)(event.target.value)} maxLength={maxLength} autoComplete="off" data-testid={`vehicle-${key}`} {...extra} />
  );
  const filled = (keys: ReadonlyArray<keyof FormState>) => keys.some((key) => form[key].trim() !== '');

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      {!fixedClient ? (
        <div className="space-y-1.5">
          <Label htmlFor="vehicle-client">{t('client')}</Label>
          <ClientPicker value={form.clientId} onChange={set('clientId')} onClientSelected={() => undefined} inline compact inputId="vehicle-client" />
          {errors.clientId ? <p className="text-xs text-destructive">{errors.clientId}</p> : null}
        </div>
      ) : null}

      <VehicleScanPanel current={form} onApply={(values) => setForm((current) => ({ ...current, ...(values as Partial<Record<ScanTarget, string>>) }))} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field(
          'plate',
          `${t('fields.plate')} *`,
          <div className="flex gap-2">
            <Input
              id="vehicle-plate"
              value={form.plate}
              onChange={(e) => set('plate')(e.target.value.toUpperCase())}
              maxLength={20}
              autoComplete="off"
              className="min-w-0 flex-1 font-mono uppercase"
              data-testid="vehicle-plate"
            />
            <Input
              id="vehicle-registrationCountry"
              aria-label={t('fields.registrationCountry')}
              title={t('fields.registrationCountry')}
              value={form.registrationCountry}
              onChange={(e) => set('registrationCountry')(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
              maxLength={2}
              autoComplete="off"
              className="w-14 text-center font-mono uppercase"
              data-testid="vehicle-registrationCountry"
            />
          </div>,
        )}
        {field(
          'vin',
          t('fields.vin'),
          <Input
            id="vehicle-vin"
            value={form.vin}
            onChange={(e) => set('vin')(e.target.value.toUpperCase())}
            maxLength={17}
            autoComplete="off"
            className="font-mono uppercase"
            data-testid="vehicle-vin"
          />,
        )}
      </div>

      {shownExisting ? (
        <div role="status" className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 sm:flex-row sm:items-center dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100" data-testid="vehicle-duplicate">
          <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t(shownExisting.match === 'vin' ? 'duplicate.vinTitle' : 'duplicate.plateTitle')}</p>
            <p>{t('duplicate.hint', { plate: shownExisting.plate, client: shownExisting.clientName ?? '—' })}</p>
          </div>
          <Button type="button" variant="outline" size="sm" asChild>
            <Link href={`/vehicles/${shownExisting._id}`} data-testid="vehicle-duplicate-open">
              {t('duplicate.open')}
            </Link>
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {field('make', t('fields.make'), textInput('make', 60, { placeholder: 'Renault' }))}
        {field('model', t('fields.model'), textInput('model', 60, { placeholder: 'Clio V' }))}
        {field(
          'mileageKm',
          t('fields.mileage'),
          <Input id="vehicle-mileageKm" type="number" inputMode="numeric" min={0} step={1} value={form.mileageKm} onChange={(e) => set('mileageKm')(e.target.value)} data-testid="vehicle-mileage" />,
        )}
        {field('firstRegistration', t('fields.firstRegistration'), <Input id="vehicle-firstRegistration" type="date" value={form.firstRegistration} onChange={(e) => set('firstRegistration')(e.target.value)} />)}
      </div>

      <Section title={t('sections.technical')} defaultOpen={filled(TECHNICAL)} testId="vehicle-section-technical">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {field('version', t('fields.version'), textInput('version', 80, { placeholder: 'Intens TCe 90' }))}
          {field(
            'manufactureYear',
            t('fields.manufactureYear'),
            <Input id="vehicle-manufactureYear" type="number" inputMode="numeric" min={1900} max={2100} step={1} value={form.manufactureYear} onChange={(e) => set('manufactureYear')(e.target.value)} />,
          )}
          {field(
            'fuel',
            t('fields.fuel'),
            <select id="vehicle-fuel" className={nativeSelectClass} value={form.fuel} onChange={(e) => set('fuel')(e.target.value)}>
              <option value="">—</option>
              {VEHICLE_FUELS.map((fuel) => (
                <option key={fuel} value={fuel}>
                  {t(`fuels.${fuel}`)}
                </option>
              ))}
            </select>,
          )}
          {field('engine', t('fields.engine'), textInput('engine', 60, { placeholder: '1.5 dCi' }))}
          {field(
            'powerKw',
            t('fields.powerKw'),
            <Input id="vehicle-powerKw" type="number" inputMode="numeric" min={0} max={2000} step={1} value={form.powerKw} onChange={(e) => set('powerKw')(e.target.value)} />,
          )}
          {field(
            'transmission',
            t('fields.transmission'),
            <select id="vehicle-transmission" className={nativeSelectClass} value={form.transmission} onChange={(e) => set('transmission')(e.target.value)}>
              <option value="">—</option>
              {VEHICLE_TRANSMISSIONS.map((value) => (
                <option key={value} value={value}>
                  {t(`transmissions.${value}`)}
                </option>
              ))}
            </select>,
          )}
          {field('colour', t('fields.colour'), textInput('colour', 40))}
        </div>
      </Section>

      <Section title={t('sections.people')} defaultOpen={filled(PEOPLE)} testId="vehicle-section-people">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field('driverName', t('fields.driverName'), textInput('driverName', 120))}
          {field('driverPhone', t('fields.driverPhone'), textInput('driverPhone', 40, { type: 'tel', inputMode: 'tel' }))}
          {field(
            'billingClientId',
            t('fields.billingClient'),
            <ContactSelect id="vehicle-billingClientId" role={null} value={form.billingClientId} onChange={set('billingClientId')} current={vehicle?.billingClient ?? null} />,
            t('fields.billingClientHint'),
          )}
          {field(
            'leasingCompanyId',
            t('fields.leasingCompany'),
            <ContactSelect id="vehicle-leasingCompanyId" role="leasing_company" value={form.leasingCompanyId} onChange={set('leasingCompanyId')} current={vehicle?.leasingCompany ?? null} />,
          )}
          {field('insurerId', t('fields.insurer'), <ContactSelect id="vehicle-insurerId" role="insurer" value={form.insurerId} onChange={set('insurerId')} current={vehicle?.insurer ?? null} />)}
          {field('insurancePolicyNumber', t('fields.insurancePolicyNumber'), textInput('insurancePolicyNumber', 60))}
        </div>
      </Section>

      {!editing ? (
        <Section title={t('sections.maintenance')} defaultOpen={false} testId="vehicle-section-maintenance">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field('nextInspectionDate', t('fields.nextInspectionDate'), <Input id="vehicle-nextInspectionDate" type="date" value={form.nextInspectionDate} onChange={(e) => set('nextInspectionDate')(e.target.value)} />)}
            {field('nextServiceDate', t('fields.nextServiceDate'), <Input id="vehicle-nextServiceDate" type="date" value={form.nextServiceDate} onChange={(e) => set('nextServiceDate')(e.target.value)} />)}
          </div>
          <p className="text-xs text-muted-foreground">{t('fields.firstRemindersHint')}</p>
        </Section>
      ) : null}

      <CustomFieldsSection entity="vehicle" value={customFields} onChange={setCustomFields} errors={customFieldErrors} className={cn('rounded-xl border p-3')} />

      {field('notes', t('fields.notes'), <Textarea id="vehicle-notes" value={form.notes} onChange={(e) => set('notes')(e.target.value)} maxLength={2000} rows={3} />)}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {translate(locale, 'vehicles.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending} data-testid="vehicle-save">
          {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {translate(locale, 'vehicles.actions.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
