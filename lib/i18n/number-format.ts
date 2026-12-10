/**
 * G-03: numbers shown in the UI follow the user's language. French: "1 234,50 €", "17 %"
 * (narrow no-break spaces from Intl); English: "€1,234.50", "17%".
 */
export type NumberLocale = 'en' | 'fr';

export function intlNumberLocale(locale: NumberLocale | null | undefined): string {
  return locale === 'en' ? 'en-GB' : 'fr-FR';
}

/** "17 %" / "17%"; "12,5 %" / "12.5%". `value` is already a percentage (17 means 17 %). */
export function formatPercentNumber(
  locale: NumberLocale | null | undefined,
  value: number,
  maximumFractionDigits = 2,
  minimumFractionDigits = 0
): string {
  const number = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(intlNumberLocale(locale), {
    style: 'percent',
    minimumFractionDigits: Math.min(minimumFractionDigits, maximumFractionDigits),
    maximumFractionDigits,
  }).format(number / 100);
}

/**
 * A decimal typed by the user, with either a comma or a point as decimal separator and spaces or
 * the other separator grouping thousands: "12,50", "12.50", "1 234,5", "1.234,50", "1,234.50".
 * Returns null for an empty text and NaN for text that is not a number.
 */
export function parseLocaleDecimal(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') {
    return Number.isFinite(text) ? text : Number.NaN;
  }
  const compact = String(text ?? '').replace(/[\s  ']/g, '');
  if (compact === '') {
    return null;
  }
  const lastComma = compact.lastIndexOf(',');
  const lastPoint = compact.lastIndexOf('.');
  let normalized = compact;
  if (lastComma !== -1 && lastPoint !== -1) {
    // Both present: the later one is the decimal separator, the other groups thousands.
    normalized = lastComma > lastPoint ? compact.replace(/\./g, '').replace(',', '.') : compact.replace(/,/g, '');
  } else if (lastComma !== -1) {
    normalized = compact.split(',').length === 2 ? compact.replace(',', '.') : compact.replace(/,/g, '');
  }
  return /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : Number.NaN;
}

/** Cents → editable amount text in the UI language, no grouping: 12050 → "120,50" (fr) / "120.50" (en). */
export function amountInputText(cents: number, locale: NumberLocale | null | undefined): string {
  const text = ((Number.isFinite(cents) ? cents : 0) / 100).toFixed(2);
  return locale === 'en' ? text : text.replace('.', ',');
}
