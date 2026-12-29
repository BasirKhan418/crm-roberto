'use client';

import { useState } from 'react';

import { TruckIcon } from 'lucide-react';
import useSWR from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import { GoodsReceiptDialog, type OpenOrderForReceipt } from '@/components/purchasing/GoodsReceiptDialog';
import { Button } from '@/components/ui/button';
import { buildKey } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { fetchJson } from '@/hooks/useCustomFields';
import { useRefreshPurchaseOrders } from '@/hooks/usePurchaseOrders';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { canReceiveGoodsUi } from '@/lib/materials/ui-access';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';

const SHOWN = 5;

/**
 * Client report 27 Dec 2026 UX-22: the orders awaiting delivery, each with « Réceptionner » (project overview, daily
 * workspace, list of orders). Nothing is shown without the right to receive or without an open order; the server lists
 * only the orders this person may receive (lib/purchasing/receipt-access.ts).
 */
export function AwaitingDeliveries({ projectId, disabled }: { projectId?: string | null; disabled?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.goodsReceipt.${key}`, vars);
  const { user } = useAuthMe();
  const refresh = useRefreshPurchaseOrders();
  const [receiving, setReceiving] = useState<{ orderId: string | null } | null>(null);
  const { data } = useSWR<{ items: OpenOrderForReceipt[] }>(canReceiveGoodsUi(user) ? buildKey('/api/purchase-orders/open-for-receipt', { projectId }) : null, fetchJson, { revalidateOnFocus: false });
  const orders = data?.items ?? [];
  if (orders.length === 0 && !receiving) return null;

  return (
    <section className="space-y-2 rounded-2xl border bg-card p-4" aria-label={t('awaiting', { count: orders.length })} data-testid="awaiting-deliveries">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <TruckIcon className="size-4 shrink-0" aria-hidden />
        {t('awaiting', { count: orders.length })}
      </h2>
      <ul className="divide-y">
        {orders.slice(0, SHOWN).map((order) => {
          const open = order.lines.filter((line) => line.remaining > 0);
          return (
            <li key={order._id} className="flex flex-col gap-2 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-semibold break-words">{[order.number, order.supplierName].filter(Boolean).join(' · ')}</p>
                <p className="text-xs break-words text-muted-foreground">
                  {[projectId ? null : order.projectLabel, order.expectedDeliveryDate ? t('expected', { date: formatDay(locale, order.expectedDeliveryDate) }) : null].filter(Boolean).join(' · ')}
                </p>
                <p className="text-xs break-words text-muted-foreground">
                  {t('remaining', { quantity: open.slice(0, 3).map((line) => `${line.description} ${formatQuantityWithUnit(locale, line.remaining, line.unit)}`).join(', ') + (open.length > 3 ? '…' : '') })}
                </p>
              </div>
              <Button type="button" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" disabled={disabled} onClick={() => setReceiving({ orderId: order._id })} data-testid={`awaiting-receive-${order.number}`}>
                {t('receiveOrder')}
              </Button>
            </li>
          );
        })}
      </ul>
      {orders.length > SHOWN ? (
        <Button type="button" variant="ghost" className="min-h-11 w-full sm:min-h-9" disabled={disabled} onClick={() => setReceiving({ orderId: null })} data-testid="awaiting-receive-all">
          {t('open')}
        </Button>
      ) : null}
      {receiving ? <GoodsReceiptDialog open onOpenChange={(open) => (open ? undefined : setReceiving(null))} projectId={projectId} orderId={receiving.orderId} onDone={() => void refresh()} /> : null}
    </section>
  );
}
