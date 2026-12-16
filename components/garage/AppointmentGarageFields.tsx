'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { AvailabilityNotice } from '@/components/garage/RepairOrderFields';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useVehicles } from '@/hooks/useVehicles';
import { useWorkshopResources } from '@/hooks/useWorkshop';
import { toLocalInput } from '@/lib/garage/repair-order';
import { translate } from '@/lib/i18n/messages';
import { vehicleLabel } from '@/lib/vehicles/format';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

export type AppointmentGarageValue = { vehicleId: string; resourceId: string; interventionType: string; notifyCustomer: boolean };

export const emptyAppointmentGarage: AppointmentGarageValue = { vehicleId: '', resourceId: '', interventionType: '', notifyCustomer: false };

/**
 * Garage block of the appointment form (automotive requirements §5): the customer's vehicle, the intervention, the bay /
 * lift (with the availability warning) and the confirmation email to the customer.
 */
export function AppointmentGarageFields({
  value,
  onChange,
  clientId,
  start,
  end,
  attendeeUserIds,
  eventId,
  confirmationSentAt,
}: {
  value: AppointmentGarageValue;
  onChange: (next: AppointmentGarageValue) => void;
  clientId: string;
  /** ISO instants of the appointment (null while incomplete). */
  start: string | null;
  end: string | null;
  attendeeUserIds: readonly string[];
  eventId?: string | null;
  confirmationSentAt?: string | null;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `garage.appointments.${key}`, vars);
  const { vehicles } = useVehicles({ clientId: clientId || null });
  const { resources } = useWorkshopResources(true, true);
  const set = (patch: Partial<AppointmentGarageValue>) => onChange({ ...value, ...patch });
  const activeResources = (resources ?? []).filter((resource) => !resource.archivedAt || resource._id === value.resourceId);
  const suggestions = t('suggestions').split('|');

  return (
    <fieldset className="space-y-3 rounded-xl border p-3" data-testid="appointment-garage">
      <legend className="px-1 text-sm font-semibold">{t('section')}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="appointment-vehicle">{t('vehicle')}</Label>
          <select
            id="appointment-vehicle"
            className={nativeSelectClass}
            value={value.vehicleId}
            onChange={(event) => set({ vehicleId: event.target.value })}
            disabled={!clientId}
            data-testid="appointment-vehicle"
          >
            <option value="">{t('noVehicle')}</option>
            {value.vehicleId && !(vehicles ?? []).some((vehicle) => vehicle._id === value.vehicleId) ? <option value={value.vehicleId}>…</option> : null}
            {(vehicles ?? []).map((vehicle) => (
              <option key={vehicle._id} value={vehicle._id}>
                {[vehicle.plate, vehicleLabel(vehicle)].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
          {!clientId ? <p className="text-xs text-muted-foreground">{t('pickClientFirst')}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="appointment-resource">{t('resource')}</Label>
          <select id="appointment-resource" className={nativeSelectClass} value={value.resourceId} onChange={(event) => set({ resourceId: event.target.value })} data-testid="appointment-resource">
            <option value="">{t('noResource')}</option>
            {activeResources.map((resource) => (
              <option key={resource._id} value={resource._id}>
                {resource.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="appointment-intervention">{t('interventionType')}</Label>
        <Input
          id="appointment-intervention"
          list="appointment-intervention-suggestions"
          value={value.interventionType}
          maxLength={120}
          placeholder={t('interventionPlaceholder')}
          onChange={(event) => set({ interventionType: event.target.value })}
          data-testid="appointment-intervention"
        />
        <datalist id="appointment-intervention-suggestions">
          {suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      </div>
      {start ? (
        <AvailabilityNotice
          from={toLocalInput(start)}
          to={toLocalInput(end)}
          resourceId={value.resourceId}
          userIds={attendeeUserIds}
          exceptEventId={eventId ?? undefined}
          resourceName={activeResources.find((resource) => resource._id === value.resourceId)?.name ?? ''}
        />
      ) : null}
      <label className="flex min-h-11 items-start gap-2 text-sm sm:min-h-9">
        <Checkbox checked={value.notifyCustomer} onCheckedChange={(next) => set({ notifyCustomer: next === true })} disabled={!clientId} className="mt-0.5" data-testid="appointment-notify-customer" />
        <span>
          {t('notifyCustomer')}
          <span className="block text-xs text-muted-foreground">
            {confirmationSentAt ? t('confirmationSentAt', { date: new Date(confirmationSentAt).toLocaleString(locale === 'en' ? 'en-GB' : 'fr-LU', { timeZone: BUSINESS_TIME_ZONE }) }) : t('notifyHint')}
          </span>
        </span>
      </label>
    </fieldset>
  );
}
