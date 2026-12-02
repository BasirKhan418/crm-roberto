/**
 * M06/B4: purchase-order money (euros) and delivery maths, pure. Each line is rounded once (roundMoney): total excl.
 * VAT = quantity × unit price, VAT = total × rate / 100, total incl. VAT = the two rounded amounts; order totals are
 * the sums of the rounded line amounts (00-GROUND-RULES §6). Totals are always recomputed server-side.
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

export function computeOrderTotals(lines: readonly LineTotals[]): OrderTotals {
  return {
    totalExclTax: roundMoney(lines.reduce((sum, line) => sum + line.totalExclTax, 0)),
    totalVat: roundMoney(lines.reduce((sum, line) => sum + line.vatAmount, 0)),
    totalInclTax: roundMoney(lines.reduce((sum, line) => sum + line.totalInclTax, 0)),
  };
}

/** Still to deliver on a line (never negative, over-deliveries included). */
export function remainingOnLine(line: { quantity: number; receivedQty?: number | null }): number {
  return Math.max(0, roundQty(line.quantity - (line.receivedQty ?? 0)));
}

/** Every line fully delivered. */
export function isFullyReceived(lines: ReadonlyArray<{ quantity: number; receivedQty?: number | null }>): boolean {
  return lines.length > 0 && lines.every((line) => remainingOnLine(line) === 0);
}
