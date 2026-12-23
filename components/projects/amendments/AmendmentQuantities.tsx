'use client';

import type { TranslationLocale } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/messages';
import { showsCurrentQuantity, type LineQuantities } from '@/lib/construction/ui-amendments';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { cn } from '@/lib/utils';

/**
 * Client list 23 Dec 2026 §4: what a quantity change does to the contract, written out: original quantity, current
 * quantity (only when an earlier amendment changed it), variation, new total. Used by the editor (live), the detail
 * page and the customer's signing page.
 */
export function AmendmentQuantities({ quantities, unit, locale, labelClassName = 'text-muted-foreground', className, testId }: {
  quantities: LineQuantities;
  unit: string | null;
  locale: TranslationLocale;
  labelClassName?: string;
  className?: string;
  testId?: string;
}) {
  const quantity = (value: number) => formatQuantityWithUnit(locale, value, unit);
  const cells = [
    { key: 'original', value: quantity(quantities.original) },
    ...(showsCurrentQuantity(quantities) ? [{ key: 'current', value: quantity(quantities.before) }] : []),
    { key: 'variation', value: `${quantities.delta > 0 ? '+' : ''}${quantity(quantities.delta)}` },
    { key: 'newTotal', value: quantity(quantities.after), strong: true, negative: quantities.after < 0 },
  ] as Array<{ key: string; value: string; strong?: boolean; negative?: boolean }>;
  return (
    <dl className={cn('grid grid-cols-2 gap-x-3 gap-y-2 text-sm', cells.length > 3 ? 'sm:grid-cols-4' : 'sm:grid-cols-3', className)} data-testid={testId}>
      {cells.map((cell) => (
        <div key={cell.key} data-quantity={cell.key}>
          <dt className={cn('text-xs', labelClassName)}>{translate(locale, `amendments.quantities.${cell.key}`)}</dt>
          <dd className={cn('tabular-nums', cell.strong && 'font-semibold', cell.negative && 'text-destructive')}>{cell.value}</dd>
        </div>
      ))}
    </dl>
  );
}
