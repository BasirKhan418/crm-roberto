'use client';

import { Badge } from '@/components/ui/badge';
import { minTread, TYRE_TREAD_LEGAL_MIN_MM, type TyreSetStatus } from '@/lib/garage/tyres';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** Garage sector (§12): shared bits of the tyre screens. Colour always comes with the status text. */
export const tyreText = (locale: TranslationLocale) => (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.tyres.${key}`, vars);

const STATUS_TONES: Record<TyreSetStatus, string> = {
  stored: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  mounted: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  returned: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  disposed: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
};

export function TyreStatusBadge({ status, locale, className }: { status: TyreSetStatus; locale: TranslationLocale; className?: string }) {
  return (
    <Badge variant="secondary" className={cn('whitespace-nowrap', STATUS_TONES[status], className)} data-testid="tyre-status">
      {translate(locale, `garage.tyres.statuses.${status}`)}
    </Badge>
  );
}

/** "6.2 · 6.1 · 5.9 · 6 mm", the lowest value highlighted under the indicator. */
export function TreadDepths({ depths, locale }: { depths: number[]; locale: TranslationLocale }) {
  if (depths.length === 0) return <span className="text-muted-foreground">—</span>;
  const low = (minTread(depths) ?? 99) < TYRE_TREAD_LEGAL_MIN_MM;
  const format = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 });
  return (
    <span className={cn('tabular-nums', low && 'font-semibold text-destructive')}>
      {depths.map((depth) => format.format(depth)).join(' · ')} mm
      {low ? <span className="ml-1 text-xs">({translate(locale, 'garage.tyres.fields.treadLow', { min: format.format(TYRE_TREAD_LEGAL_MIN_MM) })})</span> : null}
    </span>
  );
}

/** Parses "6,2" / "6.2" inputs; empty values are dropped. */
export function parseDepths(values: string[]): number[] {
  return values
    .map((value) => value.trim().replace(',', '.'))
    .filter(Boolean)
    .map(Number)
    .filter((value) => Number.isFinite(value));
}

export function tyreDescription(set: { brand: string | null; model: string | null; size: string | null; loadSpeedIndex: string | null }) {
  return [[set.brand, set.model].filter(Boolean).join(' '), set.size, set.loadSpeedIndex].filter(Boolean).join(' · ') || '—';
}
