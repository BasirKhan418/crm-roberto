'use client';

import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { useLocale } from '@/components/providers/locale-provider';

/**
 * M03/F1: renders an amount only when the API sent it. Without projectFinancials the server strips money keys
 * (value === undefined) and nothing is rendered: never "€0.00" (00-GROUND-RULES §7). `euros` are EUR (not cents).
 */
export function MoneyOrHidden({ euros, className, fallback = null }: { euros: number | null | undefined; className?: string; fallback?: React.ReactNode }) {
  const { locale } = useLocale();
  if (euros === undefined) return null;
  if (euros === null || !Number.isFinite(euros)) return <>{fallback}</>;
  return <PriceDisplay cents={Math.round(euros * 100)} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className={className} />;
}
