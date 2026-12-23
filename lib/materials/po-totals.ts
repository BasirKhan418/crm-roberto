/**
 * M06/B4: purchase-order money (euros) and delivery maths, pure. Each line is rounded once (roundMoney): total excl.
 * VAT = quantity × unit price, VAT = total × rate / 100, total incl. VAT = the two rounded amounts; order totals:
 * the sum of the rounded net amounts, and the VAT once per rate on its base (client list 23 Dec 2026 §2). Totals are always recomputed server-side.
 */
import { roundMoney, roundQty } from "@/lib/money";

export type PricedLine = { quantity: number; unitPriceExclTax: number; vatRate: number };
export type LineTotals = { totalExclTax: number; vatAmount: number; totalInclTax: number };
export type OrderTotals = { totalExclTax: number; totalVat: number; totalInclTax: number };

export function computeLineTotals(line: PricedLine): LineTotals {
  const totalExclTax = roundMoney(line.quantity * line.unitPriceExclTax);
  const vatAmount = roundMoney((totalExclTax * line.vatRate) / 100);
  return { totalExclTax, vatAmount, totalInclTax: roundMoney(totalExclTax + vatAmount) };
}

export function computeOrderTotals(lines: ReadonlyArray<{ totalExclTax?: number | null; vatRate: number | null | undefined }>): OrderTotals {
  const byRate = new Map<number, number>();
  for (const line of lines) byRate.set(line.vatRate ?? 0, (byRate.get(line.vatRate ?? 0) ?? 0) + (line.totalExclTax ?? 0));
  const totalExclTax = roundMoney([...byRate.values()].reduce((sum, base) => sum + base, 0));
  const totalVat = roundMoney([...byRate.entries()].reduce((sum, [rate, base]) => sum + roundMoney((roundMoney(base) * rate) / 100), 0));
  return { totalExclTax, totalVat, totalInclTax: roundMoney(totalExclTax + totalVat) };
}

/** Still to deliver on a line (never negative, over-deliveries included). */
export function remainingOnLine(line: { quantity: number; receivedQty?: number | null }): number {
  return Math.max(0, roundQty(line.quantity - (line.receivedQty ?? 0)));
}

/** Every line fully delivered. */
export function isFullyReceived(lines: ReadonlyArray<{ quantity: number; receivedQty?: number | null }>): boolean {
  return lines.length > 0 && lines.every((line) => remainingOnLine(line) === 0);
}
