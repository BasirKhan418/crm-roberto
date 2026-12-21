'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useNavigationGuard } from '@/components/navigation/NavigationGuardProvider';

import { ArchiveIcon, ArrowLeftIcon, CarFrontIcon, FileTextIcon, PencilIcon, ReceiptTextIcon, WrenchIcon } from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { ClaimsList } from '@/components/garage/claims/ClaimsList';
import { TyreList } from '@/components/garage/tyres/TyreList';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CustomFieldValuesList } from '@/components/custom-fields/CustomFieldValuesList';
import { ReminderDueBadge } from '@/components/vehicles/ReminderDueBadge';
import { VehicleDocuments } from '@/components/vehicles/VehicleDocuments';
import { VehicleFormDialog } from '@/components/vehicles/VehicleFormDialog';
import { VehicleReminders } from '@/components/vehicles/VehicleReminders';
import { apiMessageText, replaceQueryParam, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useTermFor } from '@/hooks/useTerm';
import { useVehicle, type VehicleHistoryItem, type VehicleItem } from '@/hooks/useVehicles';
import { formatDay } from '@/lib/business-center/format';
import { formatInvoiceDisplayNumber, getInvoiceStatusLabel, getQuoteStatusLabel, translate } from '@/lib/i18n/messages';
import { projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import type { ProjectStatus } from '@/hooks/useProjects';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import { formatMileage, vehicleLabel } from '@/lib/vehicles/format';

const TABS = ['overview', 'history', 'reminders', 'tyres', 'claims', 'documents'] as const;
type VehicleTab = (typeof TABS)[number];

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/** Garage sector: one customer vehicle — details, maintenance history, reminders, documents and photos. */
function VehiclePageContent() {
  const navigationGuard = useNavigationGuard();
  const params = useParams<{ id: string }>();
  const id = params?.id ?? null;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `vehicles.${key}`, vars);
  const canAccess = canAccessCrmPath('/vehicles', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);
  const access = (moduleKey: Parameters<typeof hasModuleActionAccess>[0]['moduleKey'], action: 'view' | 'create' | 'edit' | 'delete') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const { vehicle, reminders, history, isLoading, error, mutate } = useVehicle(!authLoading && canAccess ? id : null);
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  useEffect(() => {
    if (!authLoading && user && !canAccess) router.replace(getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules));
  }, [authLoading, canAccess, router, user]);

  const requested = searchParams?.get('tab') as VehicleTab | null;
  const tab: VehicleTab = requested && TABS.includes(requested) ? requested : 'overview';
  const title = vehicle ? vehicle.plate : t('entityName');

  if (authLoading || (isLoading && !vehicle)) {
    return (
      <CrmShell title={title}>
        <div className="space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      </CrmShell>
    );
  }
  if (!canAccess) return null;

  if (!vehicle) {
    return (
      <CrmShell title={title}>
        <div className="space-y-3">
          <Link href="/vehicles" className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" aria-hidden />
            {t('backToList')}
          </Link>
          {error?.status === 404 ? <EmptyState message={t('notFound')} /> : <ErrorMessage message={error?.message} />}
        </div>
      </CrmShell>
    );
  }

  const canEdit = access('clients', 'edit') && !vehicle.archivedAt;
  // Garage sector (§9): the vehicle's insurance claims (projects module + Business Center).
  const claimsOn = canAccessCrmPath('/claims', user?.role, user?.modulePermissions, user?.featureFlags);
  const canArchive = access('clients', 'delete') && !vehicle.archivedAt;
  const query = new URLSearchParams({ clientId: vehicle.clientId, vehicleId: vehicle._id }).toString();
  // Garage report 18 Dec 2026 (G4): a quote / invoice made here joins the vehicle's repair order when it has exactly
  // one open order (the server applies the same rule).
  const openOrders = (history?.projects ?? []).filter((row) => ['draft', 'planned', 'in_progress', 'on_hold'].includes(row.status));
  const documentQuery = openOrders.length === 1 ? `${query}&projectId=${encodeURIComponent(openOrders[0]._id)}` : query;
  const actions = [
    access('projects', 'create') && user?.featureFlags?.businessCenter
      ? { href: `/projects?new=1&${query}`, label: t('history.newRepairOrder'), icon: <WrenchIcon className="size-4" aria-hidden />, testId: 'vehicle-new-project' }
      : null,
    access('quotes', 'create') ? { href: `/quotes/new?${documentQuery}`, label: t('history.newQuote'), icon: <ReceiptTextIcon className="size-4" aria-hidden />, testId: 'vehicle-new-quote' } : null,
    access('invoices', 'create') ? { href: `/invoices/new?${documentQuery}`, label: t('history.newInvoice'), icon: <FileTextIcon className="size-4" aria-hidden />, testId: 'vehicle-new-invoice' } : null,
  ].filter((action): action is NonNullable<typeof action> => Boolean(action));

  async function archive() {
    setArchiveOpen(false);
    const result = await sendBusinessRequest(`/api/vehicles/${vehicle!._id}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('archived'));
    router.push('/vehicles');
  }

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-1">
            <Link href="/vehicles" className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeftIcon className="size-4" aria-hidden />
              {t('backToList')}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <CarFrontIcon className="size-6 text-muted-foreground" aria-hidden />
              <h1 className="font-mono text-2xl font-bold tracking-tight" data-testid="vehicle-title">
                {vehicle.plate}
              </h1>
              {vehicleLabel(vehicle) ? <span className="text-lg text-muted-foreground">{vehicleLabel(vehicle)}</span> : null}
              {vehicle.archivedAt ? <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{t('archived')}</span> : null}
            </div>
            <p className="text-sm text-muted-foreground">
              {t('client')}{locale === 'fr' ? ' :' : ':'}{' '}
              <Link href={`/clients/${vehicle.clientId}`} className="font-medium text-foreground hover:underline">
                {vehicle.clientName ?? '—'}
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => (
              <Button key={action.href} type="button" variant="outline" asChild data-testid={action.testId}>
                <Link href={action.href}>
                  {action.icon}
                  {action.label}
                </Link>
              </Button>
            ))}
            {canEdit ? (
              <Button type="button" variant="outline" onClick={() => setEditOpen(true)} data-testid="vehicle-edit">
                <PencilIcon className="size-4" aria-hidden />
                {t('edit')}
              </Button>
            ) : null}
            {canArchive ? (
              <Button type="button" variant="outline" className="text-destructive" onClick={() => setArchiveOpen(true)} data-testid="vehicle-archive">
                <ArchiveIcon className="size-4" aria-hidden />
                {t('archive')}
              </Button>
            ) : null}
          </div>
        </div>

        <Tabs value={tab} onValueChange={(next) => navigationGuard.requestLeave(() => replaceQueryParam('tab', next === 'overview' ? null : next))} className="gap-4">
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList className="w-max">
              {TABS.filter((value) => value !== 'claims' || claimsOn).map((value) => (
                <TabsTrigger key={value} value={value} className="min-h-9 px-3" data-testid={`vehicle-tab-${value}`}>
                  {t(`tabs.${value}`)}
                  {value === 'reminders' && reminders.some((reminder) => reminder.status === 'open') ? (
                    <span className="ml-1 rounded-full bg-primary/10 px-1.5 text-[11px] text-primary">{reminders.filter((reminder) => reminder.status === 'open').length}</span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="overview">
            <Overview vehicle={vehicle} />
          </TabsContent>
          <TabsContent value="history">
            <History vehicle={vehicle} history={history} />
          </TabsContent>
          <TabsContent value="reminders">
            <VehicleReminders vehicle={vehicle} reminders={reminders} canEdit={canEdit} onChanged={mutate} />
          </TabsContent>
          <TabsContent value="tyres">
            <TyreList scope={{ vehicleId: vehicle._id }} rights={{ canEdit, canDelete: access('clients', 'delete') }} createDefaults={{ clientId: vehicle.clientId, vehicleId: vehicle._id }} />
          </TabsContent>
          {claimsOn ? (
            <TabsContent value="claims">
              <ClaimsList scope={{ vehicleId: vehicle._id }} canCreate={access('projects', 'create') && !vehicle.archivedAt} createDefaults={{ clientId: vehicle.clientId, vehicleId: vehicle._id }} />
            </TabsContent>
          ) : null}
          <TabsContent value="documents">
            <VehicleDocuments vehicleId={vehicle._id} clientId={vehicle.clientId} canEdit={canEdit} />
          </TabsContent>
        </Tabs>
      </div>

      <VehicleFormDialog open={editOpen} onOpenChange={setEditOpen} vehicle={vehicle} onSaved={() => mutate()} />
      <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('archive')}</DialogTitle>
            <DialogDescription>{t('archiveConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setArchiveOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="button" variant="destructive" onClick={archive} data-testid="vehicle-archive-confirm">
              {t('archive')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CrmShell>
  );
}

function Overview({ vehicle }: { vehicle: VehicleItem }) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const { termOr } = useTermFor(user?.terminology);
  const t = (key: string) => translate(locale, `vehicles.${key}`);
  // Garage QA report 18 Dec 2026 (RG2): the next reminder is listed once, not again when it is the next service or inspection.
  const sameDay = (a?: string | null, b?: string | null) => Boolean(a && b && a.slice(0, 10) === b.slice(0, 10));
  const nextReminderRepeats = Boolean(vehicle.nextReminder && (sameDay(vehicle.nextReminder.dueDate, vehicle.nextService?.dueDate) || sameDay(vehicle.nextReminder.dueDate, vehicle.nextInspection?.dueDate)));
  const readings = [...vehicle.mileageHistory].sort((a, b) => b.at.localeCompare(a.at));
  const dash = (value: string | number | null | undefined) => (value == null || value === '' ? '—' : value);
  const contact = (ref: VehicleItem['insurer']) =>
    ref ? (
      <Link href={`/clients/${ref._id}`} className="font-medium hover:underline">
        {ref.name}
      </Link>
    ) : (
      '—'
    );
  const reminder = (item: VehicleItem['nextReminder']) =>
    item ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {t(`reminders.kinds.${item.kind}`)}
        <ReminderDueBadge dueDate={item.dueDate} />
      </span>
    ) : (
      '—'
    );
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="vehicle-identification-title">
          <h2 id="vehicle-identification-title" className="text-base font-semibold">
            {t('sections.identification')}
          </h2>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Info label={t('fields.plate')}>
              <span className="font-mono">{vehicle.plate}</span>
              {vehicle.registrationCountry ? <span className="ml-2 rounded border px-1 font-mono text-xs text-muted-foreground">{vehicle.registrationCountry}</span> : null}
            </Info>
            <Info label={t('fields.vin')}>
              <span className="font-mono">{dash(vehicle.vin)}</span>
            </Info>
            <Info label={t('fields.make')}>{dash(vehicle.make)}</Info>
            <Info label={t('fields.model')}>{[vehicle.model, vehicle.version].filter(Boolean).join(' · ') || '—'}</Info>
            <Info label={t('fields.firstRegistration')}>{vehicle.firstRegistration ? formatDay(locale, vehicle.firstRegistration) : '—'}</Info>
            <Info label={t('fields.manufactureYear')}>{dash(vehicle.manufactureYear)}</Info>
          </dl>
        </section>
        <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="vehicle-technical-title">
          <h2 id="vehicle-technical-title" className="text-base font-semibold">
            {t('sections.technical')}
          </h2>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Info label={t('fields.fuel')}>{vehicle.fuel ? t(`fuels.${vehicle.fuel}`) : '—'}</Info>
            <Info label={t('fields.engine')}>{dash(vehicle.engine)}</Info>
            <Info label={t('fields.powerKw')}>{vehicle.powerKw != null ? `${vehicle.powerKw} kW` : '—'}</Info>
            <Info label={t('fields.transmission')}>{vehicle.transmission ? t(`transmissions.${vehicle.transmission}`) : '—'}</Info>
            <Info label={t('fields.colour')}>{dash(vehicle.colour)}</Info>
            <Info label={t('fields.lastMileage')}>
              {vehicle.mileageKm != null ? `${formatMileage(vehicle.mileageKm, locale)}${vehicle.mileageAt ? ` · ${formatDay(locale, vehicle.mileageAt)}` : ''}` : '—'}
            </Info>
          </dl>
        </section>
        <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="vehicle-people-title">
          <h2 id="vehicle-people-title" className="text-base font-semibold">
            {t('sections.people')}
          </h2>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Info label={t('fields.driverName')}>
              {vehicle.driverName ? (
                <span>
                  {vehicle.driverName}
                  {vehicle.driverPhone ? (
                    <a href={`tel:${vehicle.driverPhone}`} className="ml-2 text-muted-foreground hover:underline">
                      {vehicle.driverPhone}
                    </a>
                  ) : null}
                </span>
              ) : (
                '—'
              )}
            </Info>
            <Info label={t('fields.billingClient')}>{vehicle.billingClient ? contact(vehicle.billingClient) : (vehicle.clientName ?? '—')}</Info>
            <Info label={t('fields.leasingCompany')}>{contact(vehicle.leasingCompany)}</Info>
            <Info label={t('fields.insurer')}>
              {contact(vehicle.insurer)}
              {vehicle.insurancePolicyNumber ? <span className="ml-2 font-mono text-xs text-muted-foreground">{vehicle.insurancePolicyNumber}</span> : null}
            </Info>
          </dl>
        </section>
        <CustomFieldValuesList entity="vehicle" values={vehicle.customFields} className="rounded-2xl border bg-card p-4" />
        {vehicle.notes ? <p className="rounded-2xl border bg-card p-4 text-sm whitespace-pre-wrap text-foreground/90">{vehicle.notes}</p> : null}
      </div>
      <div className="space-y-4">
        <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="vehicle-maintenance-title">
          <h2 id="vehicle-maintenance-title" className="text-base font-semibold">
            {t('sections.maintenance')}
          </h2>
          <dl className="space-y-3">
            <Info label={t('fields.nextInspection')}>{vehicle.nextInspection ? <ReminderDueBadge dueDate={vehicle.nextInspection.dueDate} /> : '—'}</Info>
            <Info label={t('fields.nextService')}>{vehicle.nextService ? <ReminderDueBadge dueDate={vehicle.nextService.dueDate} /> : '—'}</Info>
            {nextReminderRepeats || !vehicle.nextReminder ? null : <Info label={t('fields.nextReminder')}>{reminder(vehicle.nextReminder)}</Info>}
          </dl>
        </section>
        <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="vehicle-mileage-title">
          <h2 id="vehicle-mileage-title" className="text-base font-semibold">
            {t('history.mileage')}
          </h2>
          {readings.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            <ul className="divide-y text-sm" data-testid="vehicle-mileage-history">
              {readings.slice(0, 12).map((reading, index) => (
                <li key={`${reading.at}-${index}`} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="tabular-nums">{formatMileage(reading.km, locale)}</span>
                  <span className="text-xs text-muted-foreground">
                    {reading.source === 'project' ? termOr(t('history.sources.project'), 'project') : t(`history.sources.${reading.source}`)} · {formatDay(locale, reading.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function History({ vehicle, history }: { vehicle: VehicleItem; history: VehicleHistoryItem | null }) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const { termOr } = useTermFor(user?.terminology);
  const t = (key: string) => translate(locale, `vehicles.${key}`);
  type Entry = { key: string; date: string | null; kind: string; href: string; number: string; title: string | null; status: string; mileageKm: number | null; amount: number | null };
  const entries: Entry[] = [
    ...(history?.projects ?? []).map((row) => ({
      key: `p-${row._id}`,
      date: row.startDate ?? row.createdAt,
      kind: termOr(t('history.repairOrders'), 'project', { plural: true }),
      href: `/projects/${row._id}`,
      number: row.number,
      title: row.name,
      status: projectStatusLabel(locale, row.status as ProjectStatus),
      mileageKm: row.mileageKm,
      amount: null,
    })),
    // Garage QA report 18 Dec 2026 (G1): the reception and the quality control & delivery of each repair order.
    ...(history?.receptions ?? []).map((row) => ({
      key: `r-${row._id}`,
      date: row.date,
      kind: t('history.receptions'),
      href: `/projects/${row.projectId}?tab=reception`,
      number: row.projectNumber,
      title: null,
      status: t(`history.reportStatus.${row.status === 'signed' ? 'signed' : 'draft'}`),
      mileageKm: row.mileageKm,
      amount: null,
    })),
    ...(history?.deliveries ?? []).map((row) => ({
      key: `d-${row._id}`,
      date: row.date,
      kind: t('history.deliveries'),
      href: `/projects/${row.projectId}?tab=completion`,
      number: row.projectNumber,
      title: null,
      status: t(`history.reportStatus.${['draft', 'sent', 'signed', 'refused'].includes(row.status) ? row.status : 'draft'}`),
      mileageKm: row.mileageKm,
      amount: null,
    })),
    ...(history?.quotes ?? []).map((row) => ({
      key: `q-${row._id}`,
      date: row.date,
      kind: t('history.quotes'),
      href: `/quotes/${row._id}`,
      number: row.quoteNumber,
      title: row.subject,
      status: getQuoteStatusLabel(locale, row.status),
      mileageKm: row.mileageKm,
      amount: row.totalIncludingTax,
    })),
    ...(history?.invoices ?? []).map((row) => ({
      key: `i-${row._id}`,
      date: row.date,
      kind: t('history.invoices'),
      href: `/invoices/${row._id}`,
      number: formatInvoiceDisplayNumber(locale, row.invoiceNumber),
      title: row.subject,
      status: getInvoiceStatusLabel(locale, row.status),
      mileageKm: row.mileageKm,
      amount: row.totalIncludingTax,
    })),
  ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));

  return (
    <section className="space-y-3" aria-labelledby="vehicle-history-title" data-testid="vehicle-history">
      <h2 id="vehicle-history-title" className="text-base font-semibold">
        {t('history.title')} · <span className="font-mono">{vehicle.plate}</span>
      </h2>
      {entries.length === 0 ? (
        <EmptyState message={t('history.empty')} />
      ) : (
        <ol className="relative space-y-2 border-l pl-4">
          {entries.map((entry) => (
            <li key={entry.key} className="relative">
              <span className="absolute top-3 -left-[21px] size-2.5 rounded-full border-2 border-background bg-primary" aria-hidden />
              <Link href={entry.href} className="flex flex-col gap-1 rounded-xl border bg-card p-3 hover:bg-secondary/40 sm:flex-row sm:items-center sm:gap-3">
                <span className="w-24 shrink-0 text-xs text-muted-foreground">{entry.date ? formatDay(locale, entry.date) : '—'}</span>
                <span className="min-w-0 flex-1">
                  <span className="text-xs text-muted-foreground">{entry.kind}</span>
                  <span className="block truncate text-sm font-medium">
                    <span className="font-mono">{entry.number}</span>
                    {entry.title ? ` · ${entry.title}` : ''}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  {entry.mileageKm != null ? <span className="tabular-nums">{formatMileage(entry.mileageKm, locale)}</span> : null}
                  <span>{entry.status}</span>
                  {entry.amount != null ? <PriceDisplay cents={entry.amount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="text-sm font-medium text-foreground" /> : null}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function VehiclePage() {
  return (
    <Suspense fallback={null}>
      <VehiclePageContent />
    </Suspense>
  );
}
