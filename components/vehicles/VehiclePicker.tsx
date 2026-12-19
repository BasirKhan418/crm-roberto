'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { CarFrontIcon, ExternalLinkIcon, PlusIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { nativeSelectClass, VehicleFormDialog } from '@/components/vehicles/VehicleFormDialog';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useVehicles } from '@/hooks/useVehicles';
import { translate } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';
import { formatMileage, vehicleLabel } from '@/lib/vehicles/format';

export type VehiclePickerValue = {
  vehicleId: string | null;
  mileageKm: string;
};

export const emptyVehicleValue: VehiclePickerValue = {
  vehicleId: null,
  mileageKm: '',
};

/** Request keys of the picker (only for trades with vehicles: other trades send nothing and keep the document as is). */
export function vehiclePayload(enabled: boolean, value: VehiclePickerValue): { vehicleId?: string | null; vehicleMileageKm?: number | null } {
  if (!enabled) return {};
  const km = value.mileageKm.trim();
  return {
    vehicleId: value.vehicleId,
    vehicleMileageKm: value.vehicleId && km !== '' ? Number(km) : null,
  };
}

/** True when the company's trade works with vehicles (garage): the forms show the picker. */
export function useVehiclesEnabled(): boolean {
  const { user } = useAuthMe();
  return usesVehicles(user);
}

/**
 * Garage sector: the vehicle of a quote / invoice / repair order, among the selected customer's vehicles, with the
 * mileage read on the day. A new vehicle can be added inline (clients:edit). Renders nothing for other trades.
 */
export function VehiclePicker({
  clientId,
  value,
  onChange,
  disabled = false,
  idPrefix = 'doc',
  currentLabel,
  className,
  autoSelectSingle = false,
}: {
  clientId: string | null | undefined;
  value: VehiclePickerValue;
  onChange: (value: VehiclePickerValue) => void;
  disabled?: boolean;
  idPrefix?: string;
  /** Label of the document's current vehicle when it is no longer listed (archived): kept selectable. */
  currentLabel?: string | null;
  className?: string;
  /** New document: a customer with exactly one vehicle gets it selected (with its mileage), once per customer. */
  autoSelectSingle?: boolean;
}) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const enabled = usesVehicles(user);
  const canCreate = hasModuleActionAccess({
    role: user?.role,
    modulePermissions: user?.modulePermissions,
    moduleKey: 'clients',
    action: 'edit',
  });
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `vehicles.${key}`, vars);
  const { vehicles, mutate } = useVehicles({
    clientId: clientId || null,
    enabled: enabled && Boolean(clientId),
  });
  const [createOpen, setCreateOpen] = useState(false);

  // The vehicle is dropped when the customer changes (it belongs to the previous one; the API refuses it anyway).
  const previousClient = useRef(clientId);
  useEffect(() => {
    if (previousClient.current === clientId) return;
    const hadClient = Boolean(previousClient.current);
    previousClient.current = clientId;
    if (hadClient && value.vehicleId) onChange(emptyVehicleValue);
  }, [clientId, value.vehicleId, onChange]);

  // Garage browser re-test 19 Dec 2026 (RG3): the only vehicle of the customer is proposed by default.
  const autoPickedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!autoSelectSingle || !clientId || value.vehicleId || autoPickedFor.current === clientId) return;
    if (!vehicles || vehicles.length !== 1) return;
    autoPickedFor.current = clientId;
    const only = vehicles[0];
    onChange({ vehicleId: only._id, mileageKm: only.mileageKm != null ? String(only.mileageKm) : '' });
  }, [autoSelectSingle, clientId, value.vehicleId, vehicles, onChange]);

  if (!enabled) return null;
  const selected = vehicles?.find((vehicle) => vehicle._id === value.vehicleId) ?? null;

  return (
    <div className={cn('space-y-2 rounded-lg border border-border/70 bg-background/80 p-3', className)} data-testid="vehicle-picker">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${idPrefix}-vehicle`} className="inline-flex items-center gap-1.5">
          <CarFrontIcon className="size-3.5 text-muted-foreground" aria-hidden />
          {t('pickVehicle')}
        </Label>
        {selected ? (
          <Link href={`/vehicles/${selected._id}`} target="_blank" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            {t('openVehicle')}
            <ExternalLinkIcon className="size-3" aria-hidden />
          </Link>
        ) : null}
      </div>
      {!clientId ? (
        <p className="text-xs text-muted-foreground">{t('pickClientFirst')}</p>
      ) : (
        <div className="grid items-start gap-2 sm:grid-cols-2">
          <div className="flex gap-2">
            <select
              id={`${idPrefix}-vehicle`}
              className={nativeSelectClass}
              value={value.vehicleId ?? ''}
              disabled={disabled}
              onChange={(event) => {
                const next = event.target.value || null;
                const vehicle = vehicles?.find((row) => row._id === next);
                onChange({
                  vehicleId: next,
                  mileageKm: next ? value.mileageKm || (vehicle?.mileageKm != null ? String(vehicle.mileageKm) : '') : '',
                });
              }}
              data-testid="vehicle-select"
            >
              <option value="">{t('noVehicle')}</option>
              {value.vehicleId && vehicles && !selected ? <option value={value.vehicleId}>{currentLabel ?? '…'}</option> : null}
              {(vehicles ?? []).map((vehicle) => (
                <option key={vehicle._id} value={vehicle._id}>
                  {vehicle.plate}
                  {vehicleLabel(vehicle) ? ` · ${vehicleLabel(vehicle)}` : ''}
                </option>
              ))}
            </select>
            {canCreate ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-10 shrink-0"
                disabled={disabled}
                onClick={() => setCreateOpen(true)}
                aria-label={t('newVehicleForClient')}
                title={t('newVehicleForClient')}
                data-testid="vehicle-new"
              >
                <PlusIcon className="size-4" aria-hidden />
              </Button>
            ) : null}
          </div>
          {value.vehicleId ? (
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-vehicle-mileage`} className="text-xs">
                {t('mileageAtDocument')}
              </Label>
              <Input
                id={`${idPrefix}-vehicle-mileage`}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={value.mileageKm}
                disabled={disabled}
                onChange={(event) => onChange({ ...value, mileageKm: event.target.value })}
                placeholder={selected?.mileageKm != null ? formatMileage(selected.mileageKm, locale) : undefined}
                data-testid="vehicle-mileage-input"
              />
              <p className="text-[11px] text-muted-foreground">{t('mileageAtDocumentHint')}</p>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">{t('pickVehicleHint')}</p>
          )}
        </div>
      )}
      {clientId ? (
        <VehicleFormDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          clientId={clientId}
          onSaved={async (vehicle) => {
            await mutate();
            onChange({
              vehicleId: vehicle._id,
              mileageKm: vehicle.mileageKm != null ? String(vehicle.mileageKm) : '',
            });
          }}
        />
      ) : null}
    </div>
  );
}
