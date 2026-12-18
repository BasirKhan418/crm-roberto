'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { AvailabilityNotice } from '@/components/garage/RepairOrderFields';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePlanningSettings, useTeams } from '@/hooks/usePlanningSettings';
import { useVehicles } from '@/hooks/useVehicles';
import { useWorkshopResources } from '@/hooks/useWorkshop';
import { toLocalInput } from '@/lib/garage/repair-order';
import { translate } from '@/lib/i18n/messages';
import { vehicleLabel } from '@/lib/vehicles/format';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

export type AppointmentGarageValue = {
  vehicleId: string;
  resourceId: string;
  /** Universal Planning spec §5: further equipment booked with the main bay (diagnostic station, tyre machine…). */
  extraResourceIds: string[];
  interventionType: string;
  notifyCustomer: boolean;
  departmentKey: string;
  /** Estimated duration in minutes ('' = not given). */
  estimatedMinutes: string;
};

export const emptyAppointmentGarage: AppointmentGarageValue = {
  vehicleId: '',
  resourceId: '',
  extraResourceIds: [],
  interventionType: '',
  notifyCustomer: false,
  departmentKey: '',
  estimatedMinutes: '',
};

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
  onAddPeople,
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
  /** Picking a team adds its members to the attendees of the appointment. */
  onAddPeople?: (userIds: string[]) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `garage.appointments.${key}`, vars);
  const { vehicles } = useVehicles({ clientId: clientId || null });
  const { resources } = useWorkshopResources(true, true);
  const tp = (key: string) => translate(locale, `planner.dialog.${key}`);
  const { settings } = usePlanningSettings();
  const { teams } = useTeams(Boolean(onAddPeople));
  const departments = settings?.planning.departments ?? [];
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
      {activeResources.length > 1 ? (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{tp('moreResources')}</legend>
          <div className="grid max-h-32 gap-1 overflow-y-auto rounded-md border p-1 sm:grid-cols-2">
            {activeResources
              .filter((resource) => resource._id !== value.resourceId)
              .map((resource) => (
                <label key={resource._id} className="flex min-h-11 items-center gap-2 rounded px-1 text-sm hover:bg-muted/50 sm:min-h-8">
                  <Checkbox
                    checked={value.extraResourceIds.includes(resource._id)}
                    onCheckedChange={(next) =>
                      set({ extraResourceIds: next === true ? [...value.extraResourceIds, resource._id] : value.extraResourceIds.filter((id) => id !== resource._id) })
                    }
                    data-testid={`appointment-extra-resource-${resource._id}`}
                  />
                  <span className="truncate">{resource.name}</span>
                </label>
              ))}
          </div>
        </fieldset>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        {departments.length ? (
          <div className="space-y-1.5">
            <Label htmlFor="appointment-department">{tp('department')}</Label>
            <select id="appointment-department" className={nativeSelectClass} value={value.departmentKey} onChange={(event) => set({ departmentKey: event.target.value })} data-testid="appointment-department">
              <option value="">{tp('noDepartment')}</option>
              {departments.map((department) => (
                <option key={department.key} value={department.key}>
                  {department.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="appointment-estimate">{tp('estimatedMinutes')}</Label>
          <Input
            id="appointment-estimate"
            type="number"
            inputMode="numeric"
            min={0}
            max={100000}
            step={15}
            value={value.estimatedMinutes}
            onChange={(event) => set({ estimatedMinutes: event.target.value })}
            data-testid="appointment-estimate"
          />
        </div>
        {onAddPeople && (teams ?? []).length ? (
          <div className="space-y-1.5">
            <Label htmlFor="appointment-team">{tp('team')}</Label>
            <select
              id="appointment-team"
              className={nativeSelectClass}
              value=""
              onChange={(event) => {
                const team = (teams ?? []).find((row) => row._id === event.target.value);
                if (team) onAddPeople([...new Set([...(team.leaderUserId ? [team.leaderUserId] : []), ...team.memberUserIds])]);
              }}
              data-testid="appointment-team"
            >
              <option value="">{tp('addTeam')}</option>
              {(teams ?? []).map((team) => (
                <option key={team._id} value={team._id}>
                  {team.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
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
