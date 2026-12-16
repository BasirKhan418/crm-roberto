'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { SearchIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReminderDueBadge } from '@/components/vehicles/ReminderDueBadge';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useDueVehicleReminders, type VehicleReminderItem } from '@/hooks/useVehicles';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath } from '@/lib/route-access';
import { formatMileage, VEHICLE_REMINDER_KIND_ORDER } from '@/lib/vehicles/format';

const WINDOWS = { overdue: 'overdue', d30: 30, d90: 90, d365: 365, all: 'all' } as const;
type WindowKey = keyof typeof WINDOWS;

/**
 * Garages (automotive requirements §13): every open maintenance reminder of the company, soonest first, by type and
 * due window. `kind` fixes the type (« Contrôles techniques »). Rows open the vehicle on its maintenance tab.
 */
export function MaintenanceList({ kind: fixedKind, customer = false }: { kind?: string; customer?: boolean }) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.maintenance.${key}`, vars);
  const kindLabel = (kind: string) => translate(locale, `vehicles.reminders.kinds.${kind}`);
  const [dueWindow, setDueWindow] = useState<WindowKey>('d90');
  const [kind, setKind] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  // Read once per visit: whether a customer email is still to come or already due.
  const [now] = useState(() => Date.now());
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const range = WINDOWS[dueWindow];
  const { reminders, isLoading, error } = useDueVehicleReminders(range === 'overdue' ? 'all' : range, true, {
    kind: fixedKind ?? (kind || null),
    overdue: range === 'overdue',
    q: search,
    customer,
  });

  /** « Rappels clients »: whether the customer email went out, could not (no address) or when it is planned. */
  const customerState = (reminder: VehicleReminderItem) => {
    if (reminder.customerNotifiedAt) return t('customerSent', { date: formatDay(locale, reminder.customerNotifiedAt) });
    if (reminder.customerSkippedAt) return t('customerSkipped');
    const effective = new Date(reminder.estimatedDueDate ?? reminder.dueDate);
    const planned = new Date(effective.getTime() - reminder.leadDays * 24 * 60 * 60 * 1000);
    return planned.getTime() <= now ? t('customerPending') : t('customerPlanned', { date: formatDay(locale, planned.toISOString()) });
  };
  const notifiedText = (reminder: VehicleReminderItem) => (customer ? customerState(reminder) : reminder.customerNotifiedAt ? t('notified') : t('notNotified'));

  const due = (reminder: VehicleReminderItem) => (
    <span className="inline-flex flex-col items-start gap-0.5">
      <ReminderDueBadge dueDate={reminder.estimatedDueDate ?? reminder.dueDate} />
      {reminder.estimatedDueDate ? <span className="text-xs text-muted-foreground">{t('estimated', { date: formatDay(locale, reminder.estimatedDueDate) })}</span> : null}
    </span>
  );
  const mileage = (reminder: VehicleReminderItem) =>
    reminder.dueMileageKm != null ? (
      <span className="tabular-nums">
        {formatMileage(reminder.dueMileageKm, locale)}
        {reminder.mileageKm != null ? <span className="block text-xs text-muted-foreground">{t('currentMileage', { km: formatMileage(reminder.mileageKm, locale) })}</span> : null}
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  const href = (reminder: VehicleReminderItem) => `/vehicles/${reminder.vehicleId}?tab=reminders`;

  return (
    <div className="space-y-3" data-testid="maintenance-list">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="relative sm:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="h-10 pl-9" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder={t('search')} aria-label={t('search')} data-testid="maintenance-search" />
        </div>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-44">
          {t('window')}
          <select className={nativeSelectClass} value={dueWindow} onChange={(event) => setDueWindow(event.target.value as WindowKey)} data-testid="maintenance-window">
            {(Object.keys(WINDOWS) as WindowKey[]).map((key) => (
              <option key={key} value={key}>
                {t(`windows.${key}`)}
              </option>
            ))}
          </select>
        </label>
        {!fixedKind ? (
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-56">
            {t('kind')}
            <select className={nativeSelectClass} value={kind} onChange={(event) => setKind(event.target.value)} data-testid="maintenance-kind">
              <option value="">{t('allKinds')}</option>
              {VEHICLE_REMINDER_KIND_ORDER.map((value) => (
                <option key={value} value={value}>
                  {kindLabel(value)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {error ? (
        <ErrorMessage message={error.message} />
      ) : isLoading && !reminders ? (
        <Skeleton className="h-64 w-full rounded-2xl" />
      ) : !reminders || reminders.length === 0 ? (
        <EmptyState message={t(customer ? 'emptyCustomer' : fixedKind === 'inspection' ? 'emptyInspections' : 'empty')} />
      ) : isMobile ? (
        <ul className="space-y-2">
          {reminders.map((reminder) => (
            <li key={reminder._id}>
              <Link href={href(reminder)} className="block space-y-1.5 rounded-xl border bg-card p-3 hover:bg-secondary/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold">{reminder.plate ?? '—'}</span>
                  {due(reminder)}
                </div>
                <p className="text-sm">
                  {kindLabel(reminder.kind)}
                  {reminder.label ? ` · ${reminder.label}` : ''}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[reminder.clientName, reminder.vehicleLabel].filter(Boolean).join(' · ')}
                  {reminder.dueMileageKm != null ? ` · ${formatMileage(reminder.dueMileageKm, locale)}` : ''}
                </p>
                {customer ? <p className="text-xs text-muted-foreground">{customerState(reminder)}</p> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.vehicle')}</TableHead>
                <TableHead>{t('columns.customer')}</TableHead>
                {!fixedKind ? <TableHead>{t('columns.kind')}</TableHead> : null}
                <TableHead>{t('columns.due')}</TableHead>
                <TableHead>{t('columns.mileage')}</TableHead>
                <TableHead>{t(customer ? 'columns.customerReminder' : 'columns.notified')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reminders.map((reminder) => (
                <TableRow key={reminder._id} className="relative hover:bg-secondary/40">
                  <TableCell>
                    <Link href={href(reminder)} className="after:absolute after:inset-0">
                      <span className="font-mono font-semibold">{reminder.plate ?? '—'}</span>
                      {reminder.vehicleLabel ? <span className="ml-2 text-muted-foreground">{reminder.vehicleLabel}</span> : null}
                    </Link>
                  </TableCell>
                  <TableCell>{reminder.clientName ?? '—'}</TableCell>
                  {!fixedKind ? (
                    <TableCell>
                      {kindLabel(reminder.kind)}
                      {reminder.label ? <span className="block text-xs text-muted-foreground">{reminder.label}</span> : null}
                    </TableCell>
                  ) : null}
                  <TableCell>{due(reminder)}</TableCell>
                  <TableCell>{mileage(reminder)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{notifiedText(reminder)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/** The page around the list (« Entretiens périodiques », « Contrôles techniques »): garages with clients:view only. */
export function MaintenancePage({ kind, customer = false }: { kind?: string; customer?: boolean }) {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/vehicles', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);

  useEffect(() => {
    if (!authLoading && user && !canAccess) router.replace(getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules));
  }, [authLoading, canAccess, router, user]);

  const inspections = kind === 'inspection';
  const title = translate(locale, customer ? 'garage.maintenance.customerTitle' : inspections ? 'garage.maintenance.inspectionsTitle' : 'garage.maintenance.title');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess) return null;
  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{translate(locale, customer ? 'garage.maintenance.customerDescription' : inspections ? 'garage.maintenance.inspectionsDescription' : 'garage.maintenance.description')}</p>
        </div>
        <MaintenanceList kind={kind} customer={customer} />
      </div>
    </CrmShell>
  );
}
