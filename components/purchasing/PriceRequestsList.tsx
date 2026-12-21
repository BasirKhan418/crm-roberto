'use client';

import Link from 'next/link';
import { useState } from 'react';

import { ArrowLeftIcon, PlusIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { NewPriceRequestDialog } from '@/components/purchasing/NewPriceRequestDialog';
import { priceRequestStatusText } from '@/components/purchasing/PriceRequestDetail';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { usePriceRequests } from '@/hooks/usePriceRequests';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const STATUSES = ['', 'sent', 'accepted', 'closed'] as const;

/** Client spec 21 Dec 2026 §5.3: the price requests, newest first, with « Envoyée (x/N réponses) ». */
export function PriceRequestsList({ canCreate }: { canCreate: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.requests.${key}`, vars);
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { requests, pagination, isLoading, error, mutate } = usePriceRequests({ status, page, limit: 20 });

  return (
    <div className="space-y-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-11 sm:min-h-8">
        <Link href="/purchase-orders">
          <ArrowLeftIcon className="size-4" aria-hidden />
          {translate(locale, 'purchaseOrders.entityNamePlural')}
        </Link>
      </Button>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{t('listTitle')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('listSubtitle')}</p>
        </div>
        {canCreate ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setCreating(true)} data-testid="price-request-create">
            <PlusIcon className="size-4" aria-hidden />
            {t('newRequest')}
          </Button>
        ) : null}
      </div>
      <div role="group" aria-label={t('statusFilter')} className="flex flex-wrap gap-2">
        {STATUSES.map((value) => (
          <Button
            key={value || 'all'}
            type="button"
            size="sm"
            variant={status === value ? 'default' : 'outline'}
            aria-pressed={status === value}
            onClick={() => {
              setStatus(value);
              setPage(1);
            }}
          >
            {value ? t(`status.${value}`) : t('allStatuses')}
          </Button>
        ))}
      </div>
      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && requests.length === 0 ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <EmptyState message={t('empty')} actionLabel={canCreate ? t('newRequest') : undefined} onAction={() => setCreating(true)} />
      ) : (
        <ul className="space-y-2" data-testid="price-requests-list">
          {requests.map((request) => (
            <li key={request._id}>
              <Link
                href={`/purchase-orders/price-requests/${request._id}`}
                className="flex flex-col gap-1 rounded-xl border bg-card p-3 hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                data-testid={`price-request-row-${request.number}`}
              >
                <span className="min-w-0">
                  <span className="block font-semibold">{request.number}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[request.items.map((item) => item.description).join(', '), request.project ? `${request.project.number} ${request.project.name}`.trim() : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
                  {request.neededBy ? <span className="text-muted-foreground">{t('neededByShort', { date: formatDay(locale, request.neededBy) })}</span> : null}
                  <span className={cn('rounded-full border px-2 py-0.5 font-medium', request.status === 'accepted' && 'border-emerald-600 text-emerald-800 dark:text-emerald-200')}>{priceRequestStatusText(locale, request)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pagination && pagination.totalPages > 1 ? (
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={pagination.page <= 1} onClick={() => setPage((value) => value - 1)}>
            {t('previous')}
          </Button>
          <Button variant="outline" size="sm" disabled={pagination.page >= pagination.totalPages} onClick={() => setPage((value) => value + 1)}>
            {t('next')}
          </Button>
        </div>
      ) : null}
      {creating ? <NewPriceRequestDialog open onOpenChange={setCreating} /> : null}
    </div>
  );
}
