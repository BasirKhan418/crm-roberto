'use client';

import { ArrowLeftRightIcon, FileTextIcon, MapPinIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { TyreActionDialog, TyreSwapDialog } from '@/components/garage/tyres/TyreActionDialog';
import { TyreFormDialog, type TyreFormDefaults } from '@/components/garage/tyres/TyreFormDialog';
import { TreadDepths, TyreStatusBadge, tyreDescription, tyreText } from '@/components/garage/tyres/tyre-ui';
import { nativeSelectClass } from '@/components/contacts/ContactSelect';
import { useLocale } from '@/components/providers/locale-provider';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { deleteTyreSet, invoiceTyreStorage, useTyreSet, useTyreSets, type TyreSetItem } from '@/hooks/useTyres';
import { formatCents } from '@/lib/construction/billing-ui';
import { TYRE_SEASONS, TYRE_SET_STATUSES, TYRE_TRANSITIONS, type TyreAction } from '@/lib/garage/tyres';
import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

export type TyreRights = { canEdit: boolean; canDelete: boolean };

/**
 * Garage sector (§12): tyre sets of the company (Tyres page) or of a vehicle (vehicle tab). Quick search by number,
 * plate, customer, storage location or size; "stored or mounted" by default. A row opens the set: details, tread,
 * location, actions (store, mount, return, dispose, measure) and history. On a vehicle: the seasonal swap.
 */
export function TyreList({ scope, rights, createDefaults }: { scope?: { vehicleId?: string; clientId?: string }; rights: TyreRights; createDefaults?: TyreFormDefaults }) {
  const { locale } = useLocale();
  const t = tyreText(locale);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [season, setSeason] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { sets, isLoading, error, mutate } = useTyreSets({ ...scope, q: search, status: status || undefined, season: season || undefined, limit: 50 });

  return (
    <div className="space-y-3" data-testid="tyre-list">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative sm:w-80">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="h-10 pl-9" value={searchInput} maxLength={80} placeholder={t('searchPlaceholder')} aria-label={t('searchPlaceholder')} onChange={(event) => setSearchInput(event.target.value)} data-testid="tyre-search" />
          </div>
          <select className={`${nativeSelectClass} sm:w-48`} value={status} onChange={(event) => setStatus(event.target.value)} aria-label={t('fields.status')}>
            <option value="active">{t('activeStatuses')}</option>
            <option value="">{t('allStatuses')}</option>
            {TYRE_SET_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`statuses.${value}`)}
              </option>
            ))}
          </select>
          <select className={`${nativeSelectClass} sm:w-40`} value={season} onChange={(event) => setSeason(event.target.value)} aria-label={t('fields.season')}>
            <option value="">{t('allSeasons')}</option>
            {TYRE_SEASONS.map((value) => (
              <option key={value} value={value}>
                {t(`seasons.${value}`)}
              </option>
            ))}
          </select>
        </div>
        {rights.canEdit ? (
          <div className="flex flex-wrap gap-2">
            {scope?.vehicleId ? (
              <Button type="button" variant="outline" className="min-h-10" onClick={() => setSwapOpen(true)} data-testid="tyre-swap-open">
                <ArrowLeftRightIcon className="size-4" aria-hidden />
                {t('actions.swap')}
              </Button>
            ) : null}
            <Button type="button" className="min-h-10" onClick={() => setCreateOpen(true)} data-testid="tyre-new">
              <PlusIcon className="size-4" aria-hidden />
              {t('new')}
            </Button>
          </div>
        ) : null}
      </div>

      {error && !sets ? (
        <ErrorMessage message={t('loadFailed')} />
      ) : isLoading || !sets ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : sets.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y rounded-2xl border" data-testid="tyre-rows">
          {sets.map((set) => (
            <li key={set._id}>
              <button type="button" className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none" onClick={() => setOpenId(set._id)}>
                <span className="w-28 shrink-0 font-medium tabular-nums">{set.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {t(`seasons.${set.season}`)} · {tyreDescription(set)} · ×{set.quantity}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[set.client?.name, set.vehicle?.plate].filter(Boolean).join(' · ') || '—'}
                  </span>
                </span>
                {set.location ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-sm font-semibold tabular-nums">
                    <MapPinIcon className="size-3.5" aria-hidden />
                    {set.location}
                  </span>
                ) : null}
                <TyreStatusBadge status={set.status} locale={locale} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <TyreFormDialog key={createOpen ? 'open' : 'closed'} open={createOpen} onOpenChange={setCreateOpen} defaults={createDefaults} onSaved={() => void mutate()} />
      {scope?.vehicleId ? <TyreSwapDialog key={swapOpen ? 'swap-open' : 'swap-closed'} vehicleId={scope.vehicleId} open={swapOpen} onOpenChange={setSwapOpen} onDone={() => void mutate()} /> : null}
      <TyreDetailSheet id={openId} rights={rights} onOpenChange={(open) => !open && setOpenId(null)} onChanged={() => void mutate()} />
    </div>
  );
}

function TyreDetailSheet({ id, rights, onOpenChange, onChanged }: { id: string | null; rights: TyreRights; onOpenChange: (open: boolean) => void; onChanged: () => void }) {
  const { locale } = useLocale();
  const t = tyreText(locale);
  const { set, mutate } = useTyreSet(id);
  const [action, setAction] = useState<TyreAction | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [invoicing, setInvoicing] = useState(false);
  const router = useRouter();
  const dateFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeZone: BUSINESS_TIME_ZONE });
  const dateTimeFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: BUSINESS_TIME_ZONE });

  const refresh = (item?: TyreSetItem) => {
    if (item) void mutate({ success: true, item }, { revalidate: false });
    else void mutate();
    onChanged();
  };

  // Garage report 18 Dec 2026 (FG3): draft invoice of the current storage period, then open it to check and issue.
  async function invoiceStorage() {
    if (!set || invoicing) return;
    setInvoicing(true);
    const result = await invoiceTyreStorage(set._id);
    setInvoicing(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      void mutate();
      return;
    }
    toast.success(t('storageInvoice.created'));
    onChanged();
    router.push(`/invoices/${result.data.data.invoiceId}/edit`);
  }

  async function remove() {
    if (!set) return;
    const result = await deleteTyreSet(set._id);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.message));
    toast.success(t('actions.deleted'));
    onChanged();
    onOpenChange(false);
  }

  const actions = set ? (Object.keys(TYRE_TRANSITIONS) as TyreAction[]).filter((value) => TYRE_TRANSITIONS[value].from.includes(set.status) && (value !== 'mount' || set.vehicle)) : [];
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );

  return (
    <Sheet guard={false} open={id !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg" data-testid="tyre-detail">
        {!set ? (
          <>
            <SheetTitle className="sr-only">{t('title')}</SheetTitle>
            <Skeleton className="m-4 h-64" />
          </>
        ) : (
          <>
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                {set.number}
                <TyreStatusBadge status={set.status} locale={locale} />
              </SheetTitle>
              <SheetDescription>
                {t(`seasons.${set.season}`)} · {tyreDescription(set)}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-5 px-4 pb-6">
              {set.location ? (
                <div className="flex items-center gap-3 rounded-xl border bg-muted/40 p-3">
                  <MapPinIcon className="size-5 text-primary" aria-hidden />
                  <div>
                    <div className="text-xs text-muted-foreground">{t('fields.location')}</div>
                    <div className="text-xl font-bold tabular-nums" data-testid="tyre-location">
                      {set.location}
                    </div>
                  </div>
                  {set.storedAt ? <div className="ml-auto text-right text-xs text-muted-foreground">{t('fields.storedAt')}<br />{dateFormat.format(new Date(set.storedAt))}</div> : null}
                </div>
              ) : null}
              <dl className="divide-y">
                {row(t('fields.customer'), set.client ? <Link href={`/clients/${set.client._id}`} className="hover:underline">{set.client.name}</Link> : '—')}
                {row(t('fields.vehicle'), set.vehicle ? <Link href={`/vehicles/${set.vehicle._id}`} className="hover:underline">{[set.vehicle.plate, set.vehicle.label].filter(Boolean).join(' · ')}</Link> : '—')}
                {row(t('fields.quantity'), `${set.quantity}${set.withRims ? ` · ${t('fields.withRims')}` : ''}`)}
                {row(t('fields.condition'), t(`conditions.${set.condition}`))}
                {row(t('fields.tread'), <TreadDepths depths={set.treadDepthsMm} locale={locale} />)}
                {set.dot ? row(t('fields.dot'), set.dot) : null}
                {set.storageFeeCents != null ? row(t('fields.storageFee'), formatCents(locale === 'en' ? 'en' : 'fr', set.storageFeeCents)) : null}
                {set.storageInvoice ? (
                  row(
                    t('storageInvoice.action'),
                    <Link href={`/invoices/${set.storageInvoice._id}`} className="text-primary hover:underline" data-testid="tyre-storage-invoiced">
                      {t('storageInvoice.invoiced', { number: formatInvoiceDisplayNumber(locale === 'en' ? 'en' : 'fr', set.storageInvoice.invoiceNumber) })}
                    </Link>
                  )
                ) : null}
                {set.notes ? row(t('fields.notes'), <span className="whitespace-pre-line">{set.notes}</span>) : null}
              </dl>

              {rights.canEdit ? (
                <div className="flex flex-wrap gap-2">
                  {actions.map((value) => (
                    <Button key={value} type="button" size="sm" variant={value === 'dispose' ? 'outline' : 'secondary'} className="min-h-9" onClick={() => setAction(value)} data-testid={`tyre-action-${value}`}>
                      {t(`actions.${value}`)}
                    </Button>
                  ))}
                  {set.status === 'stored' && set.vehicle ? (
                    <Button type="button" size="sm" variant="secondary" className="min-h-9" onClick={() => setSwapOpen(true)} data-testid="tyre-detail-swap">
                      <ArrowLeftRightIcon className="size-4" aria-hidden />
                      {t('actions.swap')}
                    </Button>
                  ) : null}
                  {set.status === 'stored' && set.storedAt && !set.storageInvoice ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-9"
                      disabled={invoicing || !set.storageFeeCents}
                      title={!set.storageFeeCents ? t('storageInvoice.noFee') : undefined}
                      onClick={() => void invoiceStorage()}
                      data-testid="tyre-invoice-storage"
                    >
                      <FileTextIcon className="size-4" aria-hidden />
                      {invoicing ? t('storageInvoice.creating') : t('storageInvoice.action')}
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={() => setEditOpen(true)}>
                    <PencilIcon className="size-4" aria-hidden />
                    {t('actions.edit')}
                  </Button>
                  {rights.canDelete ? (
                    <Button type="button" size="sm" variant="outline" className="min-h-9 text-destructive" onClick={() => setConfirmDelete(true)}>
                      <Trash2Icon className="size-4" aria-hidden />
                      {t('actions.delete')}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{t('history.title')}</h3>
                {set.history.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
                ) : (
                  <ol className="space-y-2 border-l pl-4">
                    {set.history.map((entry) => (
                      <li key={entry._id} className="text-sm">
                        <div className="font-medium">
                          {t(`history.kinds.${entry.kind}`)}
                          {entry.location && (entry.kind === 'stored' || entry.kind === 'moved' || entry.kind === 'created') ? ` · ${entry.location}` : ''}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {[dateTimeFormat.format(new Date(entry.at)), entry.by?.name, entry.mileageKm != null ? `${entry.mileageKm.toLocaleString(locale)} km` : null, entry.project?.number].filter(Boolean).join(' · ')}
                        </div>
                        {entry.treadDepthsMm && entry.treadDepthsMm.length > 0 ? (
                          <div className="text-xs" data-testid="tyre-history-tread">
                            <TreadDepths depths={entry.treadDepthsMm} locale={locale} />
                          </div>
                        ) : null}
                        {entry.note ? <div className="text-xs whitespace-pre-line">{entry.note.startsWith('DRAFT-') ? formatInvoiceDisplayNumber(locale === 'en' ? 'en' : 'fr', entry.note) : entry.note}</div> : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
            <TyreActionDialog key={`${set._id}:${action ?? ''}`} set={set} action={action} onOpenChange={(open) => !open && setAction(null)} onDone={refresh} />
            {set.vehicle ? (
              <TyreSwapDialog key={swapOpen ? `swap-${set._id}` : 'swap-closed'} vehicleId={set.vehicle._id} initialMountId={set._id} open={swapOpen} onOpenChange={setSwapOpen} onDone={() => refresh()} />
            ) : null}
            <TyreFormDialog key={`edit:${set._id}:${editOpen}`} open={editOpen} onOpenChange={setEditOpen} set={set} onSaved={refresh} />
            <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('actions.delete')}</AlertDialogTitle>
                  <AlertDialogDescription>{t('actions.deleteConfirm')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void remove()}>{t('actions.delete')}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
