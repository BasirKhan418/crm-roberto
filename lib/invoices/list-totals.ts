import { invoiceSign } from "@/lib/invoices/kind";

type ListRow = {
  invoiceKind?: string | null;
  totalExcludingTax?: number | null;
  totalVat?: number | null;
  totalIncludingTax?: number | null;
  amountPaid?: number | null;
  remainingAmount?: number | null;
};

const cents = (value: number | null | undefined): number => Math.max(0, Math.round(Number(value ?? 0) || 0));

/**
 * Totals under an invoice list (invoices page, client profile). Client report 17 Dec 2026 (I15): a credit note
 * counts negative in HT / VAT / TTC and adds nothing to "paid" or "remaining" (its effect is already deducted
 * from the remaining amount of the invoice it credits).
 */
export function invoiceListTotals(rows: ReadonlyArray<ListRow>): { totalHT: number; totalTVA: number; totalTTC: number; totalPaid: number; totalDue: number } {
  let totalHT = 0;
  let totalTVA = 0;
  let totalTTC = 0;
  let totalPaid = 0;
  let totalDue = 0;
  for (const row of rows) {
    const sign = invoiceSign(row);
    totalHT += sign * cents(row.totalExcludingTax);
    totalTVA += sign * cents(row.totalVat);
    totalTTC += sign * cents(row.totalIncludingTax);
    if (sign < 0) continue;
    totalPaid += cents(row.amountPaid);
    totalDue += row.remainingAmount == null ? Math.max(0, cents(row.totalIncludingTax) - cents(row.amountPaid)) : cents(row.remainingAmount);
  }
  return { totalHT, totalTVA, totalTTC, totalPaid, totalDue };
}
