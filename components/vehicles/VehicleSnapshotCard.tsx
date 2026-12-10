'use client';

import Link from 'next/link';

import { CarFrontIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { formatMileage, hasVehicleDetails, vehicleLabel, type VehicleSnapshot } from '@/lib/vehicles/format';
import { cn } from '@/lib/utils';

/**
 * Garage sector: the vehicle of a quote / invoice / repair order as recorded on the document (snapshot), linking to
 * the vehicle page. Renders nothing without a vehicle.
 */
export function VehicleSnapshotCard({ vehicleId, snapshot, className }: { vehicleId?: string | null; snapshot?: VehicleSnapshot | null; className?: string }) {
  const { locale } = useLocale();
  if (!vehicleId && !hasVehicleDetails(snapshot)) return null;
  const t = (key: string) => translate(locale, `vehicles.${key}`);
  const label = vehicleLabel(snapshot);
  const rows: Array<[string, string]> = [
    [t('fields.vin'), snapshot?.vin ?? ''],
    [t('fields.mileage'), snapshot?.mileageKm != null ? formatMileage(snapshot.mileageKm, locale) : ''],
    [t('fields.firstRegistration'), snapshot?.firstRegistration ? formatDay(locale, snapshot.firstRegistration) : ''],
  ].filter((row): row is [string, string] => Boolean(row[1]));

  const plate = <span className="font-mono text-base font-semibold">{snapshot?.plate ?? '—'}</span>;
  return (
    <section className={cn('rounded-xl border bg-card p-4', className)} aria-label={t('entityName')} data-testid="vehicle-snapshot">
      <div className="flex items-center gap-2">
        <CarFrontIcon className="size-4 text-muted-foreground" aria-hidden />
        {vehicleId ? (
          <Link href={`/vehicles/${vehicleId}`} className="hover:underline">
            {plate}
          </Link>
        ) : (
          plate
        )}
        {label ? <span className="truncate text-sm text-muted-foreground">{label}</span> : null}
      </div>
      {rows.length > 0 ? (
        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
          {rows.map(([name, value]) => (
            <div key={name}>
              <dt className="text-xs text-muted-foreground">{name}</dt>
              <dd className="font-mono text-xs sm:text-sm">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
