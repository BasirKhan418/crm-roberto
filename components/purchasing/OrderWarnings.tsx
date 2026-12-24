'use client';

import { TriangleAlertIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { isAddressComplete } from '@/lib/address';
import { translate } from '@/lib/i18n/messages';
import type { OverOrder } from '@/lib/materials/over-order';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';

/**
 * Client report 24 Dec 2026 P2-23 / P2-24 / P3-24: what to check before an order leaves — a delivery address without a
 * postal code or town, no phone of the person in charge, a quantity far above the need. Never blocks.
 */
export function OrderWarnings({ address, contact, toSite, overOrders }: { address: string | null; contact: { name: string | null; phone: string | null } | null; toSite: boolean; overOrders: readonly OverOrder[] }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.warnings.${key}`, vars);
  const rows = [
    ...(isAddressComplete(address) ? [] : [t(address ? 'addressIncomplete' : 'addressMissing')]),
    ...(toSite && !contact?.phone ? [contact?.name ? t('phoneMissing', { name: contact.name }) : t('noSiteLead')] : []),
    ...overOrders.map((row) => t('overOrder', { name: row.name, ordered: formatQuantityWithUnit(locale, row.ordered, row.unit), planned: formatQuantityWithUnit(locale, row.planned, row.unit) })),
  ];
  if (rows.length === 0) return null;
  return (
    <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" role="status" data-testid="order-warnings">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <ul className="min-w-0 space-y-1">
        {rows.map((row) => (
          <li key={row}>{row}</li>
        ))}
      </ul>
    </div>
  );
}
