'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { remainingAfterReceipt } from '@/lib/materials/ui-po';

/** Client report 27 Dec 2026 UX-22: what is left on the line once the typed quantity is received, while typing. */
export function RemainingAfter({ id, remaining, text, unit }: { id: string; remaining: number; text: string; unit: string }) {
  const { locale } = useLocale();
  const after = remainingAfterReceipt(remaining, text);
  if (after === null) return null;
  const quantity = formatQuantityWithUnit(locale, Math.abs(after), unit);
  return (
    <span className={`block text-xs font-medium ${after < 0 ? 'text-amber-800 dark:text-amber-200' : after === 0 ? 'text-emerald-800 dark:text-emerald-200' : 'text-foreground/80'}`} aria-live="polite" data-testid={id}>
      {after === 0 ? translate(locale, 'purchasing.goodsReceipt.afterNone') : translate(locale, `purchasing.goodsReceipt.${after < 0 ? 'afterOver' : 'after'}`, { quantity })}
    </span>
  );
}
