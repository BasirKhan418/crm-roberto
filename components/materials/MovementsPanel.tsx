'use client';

import Link from 'next/link';
import { useState } from 'react';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useMaterialMovements, type MaterialItem } from '@/hooks/useMaterials';
import { formatDateTime } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { formatMovementQuantity, formatQuantityWithUnit } from '@/lib/materials/ui-format';

/**
 * M06/F1: the material's stock ledger (GET /api/materials/[id]/movements, newest first, 20 per page) in a side panel
 * (bottom drawer on phones). Unit costs only when the API returned them.
 */
export function MovementsPanel({ material, onOpenChange, canViewPurchaseOrders }: { material: MaterialItem; onOpenChange: (open: boolean) => void; canViewPurchaseOrders: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const [page, setPage] = useState(1);
  const { movements, pagination, isLoading, error, mutate } = useMaterialMovements(material._id, page);

  return (
    <ResponsivePanel open onOpenChange={onOpenChange} title={t('movementsTitle', { name: material.name })} description={t('movementsDescription')} testId="materials-movements">
      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && movements.length === 0 ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : movements.length === 0 ? (
        <EmptyState message={t('movementsEmpty')} />
      ) : (
        <div className="space-y-3">
          <ol className="space-y-2" data-testid="materials-movements-list">
            {movements.map((movement) => (
              <li key={movement._id} className="rounded-xl border bg-card p-3 text-sm" data-testid={`materials-movement-${movement._id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">{t(`movementType.${movement.type}`)}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(locale, movement.occurredAt)}
                      {movement.performedBy ? ` · ${movement.performedBy.name}` : ''}
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums">{formatMovementQuantity(locale, movement, material.unit)}</span>
                </div>
                {movement.note ? <p className="mt-1 whitespace-pre-line">{movement.note}</p> : null}
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {movement.fromReservedQty > 0 ? <span>{t('fromReserved', { quantity: formatQuantityWithUnit(locale, movement.fromReservedQty, material.unit) })}</span> : null}
                  {typeof movement.unitCostExclTax === 'number' ? (
                    <span>
                      {t('unitCost')} <MoneyOrHidden euros={movement.unitCostExclTax} />
                    </span>
                  ) : null}
                  {movement.projectId ? (
                    <Link href={`/projects/${movement.projectId}?tab=materials`} className="underline underline-offset-2">
                      {t('openProject')}
                    </Link>
                  ) : null}
                  {movement.purchaseOrderId && canViewPurchaseOrders ? (
                    <Link href={`/purchase-orders/${movement.purchaseOrderId}`} className="underline underline-offset-2">
                      {t('openPurchaseOrder')}
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
          {pagination && pagination.totalPages > 1 ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">{t('page', { page: pagination.page, pages: pagination.totalPages })}</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  {t('newer')}
                </Button>
                <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" disabled={page >= pagination.totalPages} onClick={() => setPage((value) => value + 1)} data-testid="materials-movements-older">
                  {t('older')}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </ResponsivePanel>
  );
}
