'use client';

import Link from 'next/link';
import { useState } from 'react';

import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { PoStatusBadge } from '@/components/purchase-orders/po-badges';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { RequirementItem } from '@/hooks/useMaterialRequirements';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { displayUnit, formatQuantityWithUnit } from '@/lib/materials/ui-format';

type Unassigned = { requirementId: string; materialId: string; materialName: string; shortage: number };
type Result = { items: PurchaseOrderItem[]; unassigned: Unassigned[] };

/**
 * M06/F1: "Create purchase orders for shortages" (POST /api/purchase-orders/from-shortages {projectId}): one draft per
 * default supplier of the short materials. The result lists the drafts (links to /purchase-orders/<id>) and warns about
 * the materials without a default supplier ("unassigned"), which need a supplier before they can be ordered.
 */
export function ShortageOrdersDialog({
  projectId,
  shortages,
  requirementIds,
  canViewPurchaseOrders,
  onOpenChange,
  onDone,
}: {
  projectId: string;
  shortages: readonly RequirementItem[];
  /** Test report v3 I6: « Commander » on one row orders only that requirement. */
  requirementIds?: string[];
  canViewPurchaseOrders: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const unitOf = new Map(shortages.map((item) => [item._id, displayUnit(item.material?.unit)]));

  async function create() {
    setSaving(true);
    setError(null);
    const response = await sendBusinessRequest<Result>('/api/purchase-orders/from-shortages', 'POST', requirementIds?.length ? { projectId, requirementIds } : { projectId });
    setSaving(false);
    if (!response.ok) {
      setError(apiMessageText(locale, response.message));
      return;
    }
    setResult({ items: response.data.items ?? [], unassigned: response.data.unassigned ?? [] });
    toast.success(t('draftsCreated', { count: response.data.items?.length ?? 0 }));
    onDone();
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t('shortagesTitle')} description={result ? t('shortagesDoneDescription') : t('shortagesDescription')} testId="req-create-pos-dialog" className="sm:max-w-lg">
      {result ? (
        <div className="space-y-3">
          {result.items.length > 0 ? (
            <ul className="space-y-2" data-testid="req-created-pos">
              {result.items.map((order) => (
                <li key={order._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold">{order.number}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {order.supplier?.name ?? ''} · {t('linesCount', { count: order.lines.length })}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <PoStatusBadge locale={locale} status={order.status} />
                    {canViewPurchaseOrders ? (
                      <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-8">
                        <Link href={`/purchase-orders/${order._id}`} data-testid={`req-created-po-${order._id}`}>
                          {t('openDraft')}
                        </Link>
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">{t('noDraftCreated')}</p>
          )}
          {result.unassigned.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-amber-700 bg-amber-50 p-3 dark:bg-amber-950" role="status" data-testid="req-unassigned">
              <p className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-100">
                <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
                {t('unassignedTitle', { count: result.unassigned.length })}
              </p>
              <ul className="space-y-1 text-sm text-amber-900 dark:text-amber-100">
                {result.unassigned.map((entry) => (
                  <li key={entry.requirementId}>
                    {entry.materialName} · {formatQuantityWithUnit(locale, entry.shortage, unitOf.get(entry.requirementId) ?? '')}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-amber-900 dark:text-amber-100">{t('unassignedHint')}</p>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} data-testid="req-create-pos-close">
              {t('close')}
            </Button>
          </DialogFooter>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="max-h-60 overflow-y-auto" tabIndex={0} role="region" aria-label={t('shortagesListLabel')}>
            <ul className="space-y-1 text-sm">
              {shortages.map((item) => (
                <li key={item._id} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">{item.material?.name ?? t('unknownMaterial')}</span>
                  <span className="font-semibold whitespace-nowrap text-red-700 dark:text-red-300">{formatQuantityWithUnit(locale, item.shortage, displayUnit(item.material?.unit))}</span>
                </li>
              ))}
            </ul>
          </div>
          {error ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="req-create-pos-error">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={saving} onClick={() => void create()} data-testid="req-create-pos-confirm">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('createDrafts')}
            </Button>
          </DialogFooter>
        </div>
      )}
    </StateDialog>
  );
}
