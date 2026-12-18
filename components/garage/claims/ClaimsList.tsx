'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { PlusIcon, SearchIcon, ShieldAlertIcon } from 'lucide-react';

import { nativeSelectClass } from '@/components/contacts/ContactSelect';
import { ClaimFormDialog, type ClaimFormDefaults } from '@/components/garage/claims/ClaimFormDialog';
import { ClaimStatusBadge, claimText, formatDay } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useClaims } from '@/hooks/useClaims';
import { CLAIM_STAGE_KEYS, CLAIM_STATUSES, isClaimStage } from '@/lib/garage/claims';

/**
 * Garage sector (§9): claims of the company (claims page), of a vehicle, a customer or a repair order (tabs), with
 * search and status filter ("in progress" by default on the claims page). Rows open /claims/[id].
 */
export function ClaimsList({
  scope,
  canCreate,
  createDefaults,
  openCreate = false,
  initialStatus,
}: {
  scope?: { vehicleId?: string; clientId?: string; contactId?: string; projectId?: string };
  /** A status from a link (the dashboard's "awaiting the insurer"); "pending" = in progress; or a stage of the menu. */
  initialStatus?: string | null;
  canCreate: boolean;
  createDefaults?: ClaimFormDefaults;
  openCreate?: boolean;
}) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const isMobile = useIsMobile();
  const scoped = Boolean(scope?.vehicleId || scope?.clientId || scope?.contactId || scope?.projectId);
  const [status, setStatus] = useState(initialStatus && (initialStatus === 'pending' || isClaimStage(initialStatus) || (CLAIM_STATUSES as readonly string[]).includes(initialStatus)) ? initialStatus : scoped ? '' : 'pending');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(openCreate);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { claims, isLoading, error, mutate } = useClaims({ ...scope, status: status || undefined, q: search, limit: 50 });

  return (
    <div className="space-y-3" data-testid="claims-list">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative sm:w-72">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="h-10 pl-9" value={searchInput} maxLength={80} placeholder={t('searchPlaceholder')} aria-label={t('searchPlaceholder')} onChange={(event) => setSearchInput(event.target.value)} />
          </div>
          <select className={`${nativeSelectClass} sm:w-56`} value={status} onChange={(event) => setStatus(event.target.value)} aria-label={t('columns.status')} data-testid="claims-status-filter">
            <option value="">{t('allStatuses')}</option>
            <option value="pending">{t('pendingOnly')}</option>
            {CLAIM_STAGE_KEYS.map((value) => (
              <option key={value} value={value}>
                {t(`stages.${value}.filter`)}
              </option>
            ))}
            {CLAIM_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`statuses.${value}`)}
              </option>
            ))}
          </select>
        </div>
        {canCreate ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setCreateOpen(true)} data-testid="claims-create">
            <PlusIcon className="size-4" aria-hidden />
            {t('new')}
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && !claims ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : !claims || claims.length === 0 ? (
        <EmptyState message={search ? t('emptySearch') : status === 'pending' ? t('emptyPending') : status ? t('emptyStatus') : t('empty')} />
      ) : isMobile ? (
        <ul className="space-y-2">
          {claims.map((claim) => (
            <li key={claim._id}>
              <Link href={`/claims/${claim._id}`} className="block rounded-xl border bg-card p-3 shadow-sm hover:bg-secondary/40" data-testid={`claim-row-${claim._id}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold">
                    <ShieldAlertIcon className="size-4 text-muted-foreground" aria-hidden />
                    {claim.number}
                  </span>
                  <ClaimStatusBadge status={claim.status} locale={locale} />
                </div>
                <p className="mt-1 text-sm">
                  {claim.vehicle ? <span className="font-mono">{claim.vehicle.plate}</span> : null} {claim.client?.name ? `· ${claim.client.name}` : ''}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(`types.${claim.type}`)}
                  {claim.insurer ? ` · ${claim.insurer.name}` : ''}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.number')}</TableHead>
                <TableHead>{t('columns.vehicle')}</TableHead>
                {!scope?.clientId ? <TableHead>{t('columns.customer')}</TableHead> : null}
                <TableHead>{t('columns.type')}</TableHead>
                <TableHead>{t('columns.insurer')}</TableHead>
                <TableHead>{t('columns.accident')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {claims.map((claim) => (
                <TableRow key={claim._id} data-testid={`claim-row-${claim._id}`}>
                  <TableCell>
                    <Link href={`/claims/${claim._id}`} className="font-semibold hover:underline">
                      {claim.number}
                    </Link>
                    {claim.claimReference ? <span className="block text-xs text-muted-foreground">{claim.claimReference}</span> : null}
                  </TableCell>
                  <TableCell>
                    {claim.vehicle ? (
                      <Link href={`/vehicles/${claim.vehicle._id}`} className="font-mono hover:underline">
                        {claim.vehicle.plate}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  {!scope?.clientId ? <TableCell>{claim.client?.name ?? '—'}</TableCell> : null}
                  <TableCell>{t(`types.${claim.type}`)}</TableCell>
                  <TableCell>{claim.insurer?.name ?? '—'}</TableCell>
                  <TableCell>{formatDay(claim.accidentDate, locale)}</TableCell>
                  <TableCell>
                    <ClaimStatusBadge status={claim.status} locale={locale} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {canCreate ? <ClaimFormDialog key={createOpen ? 'open' : 'closed'} open={createOpen} onOpenChange={setCreateOpen} defaults={createDefaults ?? { clientId: scope?.clientId, vehicleId: scope?.vehicleId, projectId: scope?.projectId }} /> : null}
    </div>
  );
}
