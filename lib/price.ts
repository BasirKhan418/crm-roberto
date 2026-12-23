
import { parseLocaleDecimal } from '@/lib/i18n/number-format';
import { vatOfCents } from '@/lib/money';

/** Euros (number, or text with a decimal comma or point: "12,50", "1 234.5") → cents; NaN when not a number. */
export function eurosToCents(euros: string | number): number {
  const value = parseLocaleDecimal(euros);
  return value === null ? Number.NaN : Math.round(value * 100);
}


export function centsToEuros(cents: number): string {
  return (cents / 100).toFixed(2);
}


export function formatCurrencyFromCents(
  cents: number,
  locale: string = 'fr-FR',
  currency: string = 'EUR',
  options?: Intl.NumberFormatOptions
) {
  const minimumFractionDigits = options?.minimumFractionDigits ?? 2;
  const maximumFractionDigits = options?.maximumFractionDigits ?? Math.max(2, minimumFractionDigits);

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    ...options,
    minimumFractionDigits: Math.min(minimumFractionDigits, maximumFractionDigits),
    maximumFractionDigits,
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}


export function calcLineItem(unitPriceCents: number, quantity: number, vatRate: number) {
  const totalExclTax = unitPriceCents * quantity;
  const vatAmount = vatOfCents(totalExclTax, vatRate);
  const totalInclTax = totalExclTax + vatAmount;

  return { totalExclTax, vatAmount, totalInclTax };
}


export function calcQuoteTotals(
  lineItems: Array<{ unitPriceExcludingTax: number; quantity: number; vatRate: number }>
) {
  let totalExcludingTax = 0;
  const byRate = new Map<number, number>();

  for (const item of lineItems) {
    const { totalExclTax } = calcLineItem(
      item.unitPriceExcludingTax,
      item.quantity,
      item.vatRate
    );
    totalExcludingTax += totalExclTax;
    byRate.set(item.vatRate, (byRate.get(item.vatRate) ?? 0) + totalExclTax);
  }
  const totalVat = [...byRate.entries()].reduce((sum, [rate, base]) => sum + vatOfCents(base, rate), 0);

  return {
    totalExcludingTax,
    totalVat,
    totalIncludingTax: totalExcludingTax + totalVat,
  };
}


export function nextQuoteNumber(lastNumber: string | null): string {
  const year = new Date().getFullYear();
  const prefix = `DEV-${year}-`;

  if (!lastNumber || !lastNumber.startsWith(prefix)) {
    // No quote this year yet — start at 001
    return `${prefix}001`;
  }

  const counter = parseInt(lastNumber.slice(prefix.length), 10);
  return `${prefix}${String((Number.isFinite(counter) ? counter : 0) + 1).padStart(3, '0')}`;
}

export function nextInvoiceNumber(lastNumber: string | null, year?: number): string {
  const y = year ?? new Date().getFullYear();
  const prefix = `FAC-${y}-`;
  const legacyPrefixes = [`FAC-${y}-`, `INV-${y}-`];

  if (!lastNumber || !legacyPrefixes.some((candidate) => lastNumber.startsWith(candidate))) {
    return `${prefix}001`;
  }

  const num = parseInt(lastNumber.split('-')[2], 10);
  return `${prefix}${String((Number.isFinite(num) ? num : 0) + 1).padStart(3, '0')}`;
}
