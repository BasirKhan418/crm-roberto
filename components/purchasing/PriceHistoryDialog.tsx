'use client';

import Link from 'next/link';

import { unitText } from '@/lib/units/display';
import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import type { MaterialItem } from '@/hooks/useMaterials';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';

/** Client spec 21 Dec 2026 §5.3 « Prix et délais de chaque fournisseur mémorisés sur l'article (historique) ». */
export function PriceHistoryDialog({ material, onOpenChange }: { material: MaterialItem; onOpenChange: (open: boolean) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.stock.${key}`, vars);
  const rows = material.priceHistory ?? [];
  return (
    <StateDialog open onOpenChange={onOpenChange} title={t('historyTitle', { name: material.name })} description={t('historyDescription')} testId="materials-price-history" className="sm:max-w-xl">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('historyEmpty')}</p>
      ) : (
        <ul className="divide-y text-sm">
          {rows.map((row, index) => (
            <li key={`${row.priceRequestId ?? 'manual'}-${row.supplierId}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="block font-medium">{row.supplierName || '–'}</span>
                <span className="block text-xs text-muted-foreground">
                  {[row.at ? formatDay(locale, row.at) : null, row.deliveryDate ? t('historyDelivery', { date: formatDay(locale, row.deliveryDate) }) : null, row.leadDays !== null ? t('historyLead', { days: row.leadDays }) : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {typeof row.unitPriceExclTax === 'number' ? (
                  <span className="font-semibold tabular-nums">
                    <MoneyOrHidden euros={row.unitPriceExclTax} /> / {unitText(material.unit)}
                  </span>
                ) : null}
                {row.accepted ? <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">{t('historyAccepted')}</span> : null}
                {row.priceRequestId ? (
                  <Link href={`/purchase-orders/price-requests/${row.priceRequestId}`} className="text-xs underline underline-offset-2">
                    {t('historyOpen')}
                  </Link>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </StateDialog>
  );
}
