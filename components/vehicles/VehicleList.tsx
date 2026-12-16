'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { CarFrontIcon, PlusIcon, SearchIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReminderDueBadge } from '@/components/vehicles/ReminderDueBadge';
import { VehicleFormDialog } from '@/components/vehicles/VehicleFormDialog';
import { useIsMobile } from '@/hooks/use-mobile';
import { useVehicles, type VehicleItem } from '@/hooks/useVehicles';
import { translate } from '@/lib/i18n/messages';
import { formatMileage, vehicleContactRoles, vehicleLabel } from '@/lib/vehicles/format';

/**
 * Garage sector: vehicles of the company (vehicles page) or of one customer (client page tab), with search, the
 * last mileage and the next maintenance. Rows open /vehicles/[id].
 */
export function VehicleList({
  clientId,
  contactId,
  canCreate,
  showClient = !clientId && !contactId,
}: {
  clientId?: string;
  /** Client 360°: the vehicles this contact owns, is billed for, leases or insures (with the role of each). */
  contactId?: string;
  canCreate: boolean;
  showClient?: boolean;
}) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `vehicles.${key}`, vars);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { vehicles, isLoading, error, mutate } = useVehicles({
    clientId,
    contactId,
    q: search,
  });
  const ownerFor = clientId ?? contactId;

  const roles = (vehicle: VehicleItem) => {
    if (!contactId) return null;
    const list = vehicleContactRoles(vehicle, contactId);
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {list.map((role) => (
          <Badge key={role} variant={role === 'owner' ? 'secondary' : 'outline'} data-testid={`vehicle-role-${role}`}>
            {t(`contactRoles.${role}`)}
          </Badge>
        ))}
        {!list.includes('owner') && vehicle.clientName ? (
          <Link href={`/clients/${vehicle.clientId}`} className="text-xs text-muted-foreground hover:underline">
            {t('ownedBy', { name: vehicle.clientName })}
          </Link>
        ) : null}
      </span>
    );
  };

  const nextMaintenance = (vehicle: VehicleItem) =>
    vehicle.nextReminder ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span>{t(`reminders.kinds.${vehicle.nextReminder.kind}`)}</span>
        <ReminderDueBadge dueDate={vehicle.nextReminder.dueDate} />
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );

  return (
    <div className="space-y-3" data-testid={ownerFor ? 'client-vehicles' : 'vehicles-list'}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:w-80">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            className="h-10 pl-9"
            value={searchInput}
            maxLength={60}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            onChange={(event) => setSearchInput(event.target.value)}
            data-testid="vehicles-search"
          />
        </div>
        {canCreate ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setCreateOpen(true)} data-testid="vehicles-create">
            <PlusIcon className="size-4" aria-hidden />
            {t('add')}
          </Button>
        ) : null}
      </div>

      {error ? <ErrorMessage message={error.message} /> : null}
      {isLoading && !vehicles ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : !vehicles || vehicles.length === 0 ? (
        <EmptyState message={search ? t('emptySearch') : ownerFor ? t('emptyClient') : t('empty')} />
      ) : isMobile ? (
        <ul className="space-y-2">
          {vehicles.map((vehicle) => (
            <li key={vehicle._id}>
              <Link href={`/vehicles/${vehicle._id}`} className="block rounded-xl border bg-card p-3 shadow-sm hover:bg-secondary/40" data-testid={`vehicle-row-${vehicle._id}`}>
                <div className="flex items-center gap-2">
                  <CarFrontIcon className="size-4 text-muted-foreground" aria-hidden />
                  <span className="font-mono font-semibold">{vehicle.plate}</span>
                  <span className="truncate text-sm text-muted-foreground">{vehicleLabel(vehicle)}</span>
                </div>
                {showClient && vehicle.clientName ? <p className="mt-1 text-sm">{vehicle.clientName}</p> : null}
                {contactId ? <div className="mt-1">{roles(vehicle)}</div> : null}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {vehicle.mileageKm != null ? <span>{formatMileage(vehicle.mileageKm, locale)}</span> : null}
                  {nextMaintenance(vehicle)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('fields.plate')}</TableHead>
                <TableHead>
                  {t('fields.make')} / {t('fields.model')}
                </TableHead>
                {showClient ? <TableHead>{t('client')}</TableHead> : null}
                {contactId ? <TableHead>{t('contactRole')}</TableHead> : null}
                <TableHead>{t('fields.vin')}</TableHead>
                <TableHead className="text-right">{t('fields.lastMileage')}</TableHead>
                <TableHead>{t('fields.nextReminder')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vehicles.map((vehicle) => (
                <TableRow key={vehicle._id} data-testid={`vehicle-row-${vehicle._id}`}>
                  <TableCell>
                    <Link href={`/vehicles/${vehicle._id}`} className="font-mono font-semibold hover:underline">
                      {vehicle.plate}
                    </Link>
                  </TableCell>
                  <TableCell>{vehicleLabel(vehicle) || <span className="text-muted-foreground">—</span>}</TableCell>
                  {showClient ? (
                    <TableCell>
                      {vehicle.clientName ? (
                        <Link href={`/clients/${vehicle.clientId}`} className="hover:underline">
                          {vehicle.clientName}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ) : null}
                  {contactId ? <TableCell>{roles(vehicle)}</TableCell> : null}
                  <TableCell className="font-mono text-xs">{vehicle.vin ?? '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{vehicle.mileageKm != null ? formatMileage(vehicle.mileageKm, locale) : '—'}</TableCell>
                  <TableCell>{nextMaintenance(vehicle)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <VehicleFormDialog open={createOpen} onOpenChange={setCreateOpen} clientId={ownerFor ?? null} onSaved={() => mutate()} />
    </div>
  );
}
