'use client';

import { useState } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { VehicleItem } from '@/hooks/useVehicles';
import { translate } from '@/lib/i18n/messages';
import { VEHICLE_FUELS } from '@/lib/vehicles/format';

export const nativeSelectClass = 'h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60';

type FormState = {
  clientId: string;
  plate: string;
  make: string;
  model: string;
  vin: string;
  firstRegistration: string;
  fuel: string;
  mileageKm: string;
  notes: string;
};

const emptyState = (clientId: string): FormState => ({
  clientId,
  plate: '',
  make: '',
  model: '',
  vin: '',
  firstRegistration: '',
  fuel: '',
  mileageKm: '',
  notes: '',
});

function fromVehicle(vehicle: VehicleItem): FormState {
  return {
    clientId: vehicle.clientId,
    plate: vehicle.plate,
    make: vehicle.make ?? '',
    model: vehicle.model ?? '',
    vin: vehicle.vin ?? '',
    firstRegistration: vehicle.firstRegistration ? vehicle.firstRegistration.slice(0, 10) : '',
    fuel: vehicle.fuel ?? '',
    mileageKm: vehicle.mileageKm != null ? String(vehicle.mileageKm) : '',
    notes: vehicle.notes ?? '',
  };
}

/**
 * Garage sector: create or edit a customer vehicle. With `clientId` the customer is fixed (client page, document
 * forms); without it a customer picker is shown (vehicles page).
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="vehicle-form">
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
  const t = (key: string) => translate(locale, `vehicles.${key}`);
  const [form, setForm] = useState<FormState>(() => (vehicle ? fromVehicle(vehicle) : emptyState(clientId ?? '')));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const set = (key: keyof FormState) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const editing = Boolean(vehicle);
  const fixedClient = editing || Boolean(clientId);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!form.plate.trim()) nextErrors.plate = t('validation.plateRequired');
    if (!fixedClient && !form.clientId) nextErrors.clientId = translate(locale, 'vehicles.errors.clientNotFound');
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const body = {
      ...(editing ? {} : { clientId: form.clientId }),
      plate: form.plate.trim(),
      make: form.make.trim() || null,
      model: form.model.trim() || null,
      vin: form.vin.trim() || null,
      firstRegistration: form.firstRegistration || null,
      fuel: form.fuel || null,
      mileageKm: form.mileageKm.trim() === '' ? null : Number(form.mileageKm),
      notes: form.notes.trim() || null,
    };
    setPending(true);
    const result = await sendBusinessRequest<{ item: VehicleItem }>(editing ? `/api/vehicles/${vehicle!._id}` : '/api/vehicles', editing ? 'PATCH' : 'POST', body);
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t(editing ? 'saved' : 'created'));
    await onSaved(result.data.item);
    onClose();
  }

  const field = (key: keyof FormState, label: string, input: React.ReactNode) => (
    <div className="space-y-1.5">
      <Label htmlFor={`vehicle-${key}`}>{label}</Label>
      {input}
      {errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      {!fixedClient ? (
        <div className="space-y-1.5">
          <Label htmlFor="vehicle-client">{t('client')}</Label>
          <ClientPicker value={form.clientId} onChange={set('clientId')} onClientSelected={() => undefined} inline compact inputId="vehicle-client" />
          {errors.clientId ? <p className="text-xs text-destructive">{errors.clientId}</p> : null}
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field(
          'plate',
          `${t('fields.plate')} *`,
          <Input
            id="vehicle-plate"
            value={form.plate}
            onChange={(e) => set('plate')(e.target.value.toUpperCase())}
            maxLength={20}
            autoComplete="off"
            className="font-mono uppercase"
            data-testid="vehicle-plate"
          />,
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
        {field('make', t('fields.make'), <Input id="vehicle-make" value={form.make} onChange={(e) => set('make')(e.target.value)} maxLength={60} placeholder="Renault" data-testid="vehicle-make" />)}
        {field(
          'model',
          t('fields.model'),
          <Input id="vehicle-model" value={form.model} onChange={(e) => set('model')(e.target.value)} maxLength={60} placeholder="Clio V" data-testid="vehicle-model" />,
        )}
        {field(
          'firstRegistration',
          t('fields.firstRegistration'),
          <Input id="vehicle-firstRegistration" type="date" value={form.firstRegistration} onChange={(e) => set('firstRegistration')(e.target.value)} />,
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
        {field(
          'mileageKm',
          t('fields.mileage'),
          <Input id="vehicle-mileageKm" type="number" inputMode="numeric" min={0} step={1} value={form.mileageKm} onChange={(e) => set('mileageKm')(e.target.value)} data-testid="vehicle-mileage" />,
        )}
      </div>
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
