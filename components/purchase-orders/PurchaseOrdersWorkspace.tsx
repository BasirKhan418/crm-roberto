'use client';

import Link from 'next/link';
import { useState } from 'react';

import { PackageCheckIcon, PlusIcon, ScaleIcon } from 'lucide-react';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { SupplierCombobox } from '@/components/materials/pickers';
import { NewPurchaseOrderDialog } from '@/components/purchase-orders/NewPurchaseOrderDialog';
import { PoRiskBadges, PoStatusBadge } from '@/components/purchase-orders/po-badges';
import { AwaitingDeliveries } from '@/components/purchasing/AwaitingDeliveries';
import { GoodsReceiptDialog } from '@/components/purchasing/GoodsReceiptDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePurchaseOrders, useRefreshPurchaseOrders, type PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from '@/lib/materials/constants';
import type { PurchaseOrdersUiAccess } from '@/lib/materials/ui-access';
import { sortByExpectedDate } from '@/lib/materials/ui-po';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 50;
type Sort = 'created' | 'expected_asc' | 'expected_desc';

/**
 * M06/F2: purchase orders (GET /api/purchase-orders): status filter chips (with text labels), supplier filter, risk
 * badges with text, sort by expected delivery day (within the loaded page; the API pages newest first), a table on
 * desktop and cards on phones. Totals only when the API returned them (M06-D5).
 */
export function PurchaseOrdersWorkspace({ access, canPickSupplier, initialStatus }: { access: PurchaseOrdersUiAccess; canPickSupplier: boolean; initialStatus: PurchaseOrderStatus | '' }) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const [status, setStatus] = useState<PurchaseOrderStatus | ''>(initialStatus);
  const [supplier, setSupplier] = useState<{ id: string; label: string } | null>(null);
  const [sort, setSort] = useState<Sort>('created');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  // Client report 27 Dec 2026 UX-22: « Réceptionner » directly on an order awaiting delivery.
  const [receiving, setReceiving] = useState<PurchaseOrderItem | null>(null);
  const refreshAll = useRefreshPurchaseOrders();
  const receivable = (order: PurchaseOrderItem) => access.canEdit && (order.status === 'sent' || order.status === 'partially_received');
  const receiveButton = (order: PurchaseOrderItem, className: string) => (
    <Button type="button" variant="outline" size="sm" className={className} onClick={() => setReceiving(order)} data-testid={`po-row-receive-${order._id}`}>
      <PackageCheckIcon className="size-4" aria-hidden />
      {translate(locale, 'purchasing.goodsReceipt.receiveOrder')}
    </Button>
  );
  const { orders, pagination, isLoading, error, mutate } = usePurchaseOrders({ status, supplierId: supplier?.id ?? '', page, limit: PAGE_SIZE });
  const sorted: PurchaseOrderItem[] = sort === 'created' ? orders : sortByExpectedDate(orders, sort === 'expected_asc' ? 'asc' : 'desc');
  const showTotals = orders.some((order) => typeof order.totalExclTax === 'number');
  const hasFilters = Boolean(status || supplier);

  const chip = (value: PurchaseOrderStatus | '', label: string) => (
    <Button
      key={value || 'all'}
      type="button"
      size="sm"
      variant={status === value ? 'default' : 'outline'}
      className="min-h-11 rounded-full sm:min-h-8"
      aria-pressed={status === value}
      onClick={() => {
        setStatus(value);
        setPage(1);
      }}
      data-testid={`po-filter-${value || 'all'}`}
    >
      {label}
    </Button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{translate(locale, 'purchaseOrders.entityNamePlural')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Client spec 21 Dec 2026 §5.3: the supplier price requests (comparison in cards). */}
          <Button asChild variant="outline" className="min-h-11 sm:min-h-9" data-testid="po-price-requests-link">
            <Link href="/purchase-orders/price-requests">
              <ScaleIcon className="size-4" aria-hidden />
              {translate(locale, 'purchasing.requests.listTitle')}
            </Link>
          </Button>
          {access.canCreate && canPickSupplier ? (
            <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setCreating(true)} data-testid="po-create">
              <PlusIcon className="size-4" aria-hidden />
              {t('newOrder')}
            </Button>
          ) : null}
        </div>
      </div>

      {status || supplier || page > 1 ? null : <AwaitingDeliveries />}

      <div className="space-y-3">
        <div role="group" aria-label={t('statusFilter')} className="flex flex-wrap gap-2">
          {chip('', t('allStatuses'))}
          {PURCHASE_ORDER_STATUSES.map((value) => chip(value, t(`statusLabel.${value}`)))}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {canPickSupplier ? (
            <div className="space-y-1.5 sm:w-80">
              <Label htmlFor="po-supplier-filter">{t('supplierFilter')}</Label>
              <SupplierCombobox
                inputId="po-supplier-filter"
                selected={supplier}
                onSelect={(picked) => {
                  setSupplier(picked ? { id: picked.id, label: picked.label } : null);
                  setPage(1);
                }}
                testId="po-supplier-filter"
              />
            </div>
          ) : null}
          <div className="space-y-1.5 sm:w-64">
            <Label htmlFor="po-sort">{t('sort')}</Label>
            <select id="po-sort" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={sort} onChange={(event) => setSort(event.target.value as Sort)} data-testid="po-sort">
              <option value="created">{t('sortCreated')}</option>
              <option value="expected_asc">{t('sortExpectedAsc')}</option>
              <option value="expected_desc">{t('sortExpectedDesc')}</option>
            </select>
          </div>
        </div>
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && orders.length === 0 ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState message={hasFilters ? t('emptyFiltered') : t('empty')} />
      ) : (
        <>
          {isMobile ? (
            <ul className="space-y-3" data-testid="po-cards">
              {sorted.map((order) => (
                <li key={order._id} className={cn('space-y-2 rounded-2xl border bg-card p-4 shadow-sm', order.riskFlags.length > 0 && 'border-l-4 border-l-red-600')} data-testid={`po-row-${order._id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/purchase-orders/${order._id}`} className="min-w-0 hover:text-primary">
                      <p className="truncate text-sm font-semibold">{order.number}</p>
                      <p className="text-xs break-words text-muted-foreground">{order.supplier?.name ?? '–'}</p>
                    </Link>
                    <PoStatusBadge locale={locale} status={order.status} testId={`po-status-${order._id}`} />
                  </div>
                  <dl className="space-y-1 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">{t('expectedDate')}</dt>
                      <dd>{order.expectedDeliveryDate ? formatDay(locale, order.expectedDeliveryDate) : t('notSet')}</dd>
                    </div>
                    {order.project ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">{t('project')}</dt>
                        <dd className="break-words">{`${order.project.number} ${order.project.name}`.trim()}</dd>
                      </div>
                    ) : null}
                    {typeof order.totalInclTax === 'number' ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">{t('totalInclTax')}</dt>
                        <dd>
                          <MoneyOrHidden euros={order.totalInclTax} />
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  <PoRiskBadges locale={locale} flags={order.riskFlags} testIdPrefix={`po-risk-${order._id}`} />
                  {receivable(order) ? receiveButton(order, 'min-h-11 w-full') : null}
                  <Button asChild variant="outline" size="sm" className="min-h-11 w-full">
                    <Link href={`/purchase-orders/${order._id}`}>{t('open')}</Link>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('colNumber')}</TableHead>
                    <TableHead>{t('supplier')}</TableHead>
                    <TableHead>{t('project')}</TableHead>
                    <TableHead>{t('colStatus')}</TableHead>
                    <TableHead aria-sort={sort === 'created' ? undefined : sort === 'expected_asc' ? 'ascending' : 'descending'}>{t('expectedDate')}</TableHead>
                    <TableHead>{t('colRisks')}</TableHead>
                    {showTotals ? <TableHead className="text-right">{t('totalInclTax')}</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sorted.map((order) => (
                    <TableRow key={order._id} data-testid={`po-row-${order._id}`}>
                      <TableCell>
                        <Link href={`/purchase-orders/${order._id}`} className="font-semibold hover:text-primary" data-testid={`po-link-${order._id}`}>
                          {order.number}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{t('linesCount', { count: order.lines.length })}</span>
                      </TableCell>
                      <TableCell className="max-w-48 break-words whitespace-normal">{order.supplier?.name ?? '–'}</TableCell>
                      <TableCell className="max-w-48 text-xs break-words whitespace-normal">{order.project ? `${order.project.number} ${order.project.name}`.trim() : '–'}</TableCell>
                      <TableCell>
                        <PoStatusBadge locale={locale} status={order.status} testId={`po-status-${order._id}`} />
                        {receivable(order) ? receiveButton(order, 'mt-1 flex') : null}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{order.expectedDeliveryDate ? formatDay(locale, order.expectedDeliveryDate) : '–'}</TableCell>
                      <TableCell>
                        <PoRiskBadges locale={locale} flags={order.riskFlags} testIdPrefix={`po-risk-${order._id}`} />
                      </TableCell>
                      {showTotals ? (
                        <TableCell className="text-right whitespace-nowrap">
                          <MoneyOrHidden euros={order.totalInclTax} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {pagination && pagination.totalPages > 1 ? (
            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {t('page', { page: pagination.page, pages: pagination.totalPages })} · {t('total', { count: pagination.total })}
              </p>
              <div className="flex w-full gap-2 sm:w-auto">
                <Button variant="outline" size="sm" className="min-h-11 flex-1 sm:min-h-8 sm:flex-none" disabled={pagination.page <= 1} onClick={() => setPage((value) => value - 1)}>
                  {t('previous')}
                </Button>
                <Button variant="outline" size="sm" className="min-h-11 flex-1 sm:min-h-8 sm:flex-none" disabled={pagination.page >= pagination.totalPages} onClick={() => setPage((value) => value + 1)}>
                  {t('next')}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
      {creating ? <NewPurchaseOrderDialog onOpenChange={setCreating} /> : null}
      {receiving ? <GoodsReceiptDialog open onOpenChange={(open) => (open ? undefined : setReceiving(null))} projectId={receiving.projectId} orderId={receiving._id} onDone={() => void refreshAll()} /> : null}
    </div>
  );
}
