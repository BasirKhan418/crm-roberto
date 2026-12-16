/**
 * Test report C6: retenue de garantie (retention money) on a construction contract.
 *
 * Reading chosen (the report asks for "pourcentage et libération"): the project's billing schedule carries a retention
 * percentage (0 to RETENTION_MAX_PERCENT, usually 5 %) and a planned release date (the end of the guarantee period).
 * Every progress and final invoice of the project then withholds that percentage of its amount INCLUDING VAT: the
 * invoice keeps its full totals and VAT (the retention is not a discount), prints "Retention X %" and "Net to pay",
 * and only the net is due until the retention is released. Advance (deposit) invoices withhold nothing. Releasing the
 * retention (a manager's action once the guarantee period ends) makes the withheld amounts due again.
 *
 * Pure and shared by the server and the UI. Money is integer cents, rounded once.
 */
import { creditedIncludingTaxByInvoice, retentionAfterCredits, roundCents } from "@/lib/construction/project-finance";

export const RETENTION_MAX_PERCENT = 10;
export const RETENTION_USUAL_PERCENT = 5;

export type InvoiceRetention = {
  /** Percentage of the amount including VAT withheld (0 < percent ≤ RETENTION_MAX_PERCENT, 2 decimals). */
  percent: number;
  /** Amount withheld, cents. */
  amount: number;
  /** When the retention was released (the amount is then due); null while withheld. */
  releasedAt?: Date | string | null;
};

const finite = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** A stored or typed percentage, clamped to 0–RETENTION_MAX_PERCENT with 2 decimals (0 when invalid). */
export function normaliseRetentionPercent(value: unknown): number {
  const percent = finite(value);
  if (percent <= 0) return 0;
  return Math.round(Math.min(RETENTION_MAX_PERCENT, percent) * 100) / 100;
}

/** Whether an invoice kind withholds the retention (progress and final invoices only). */
export function withholdsRetention(invoiceKind: string | null | undefined): boolean {
  return invoiceKind === "progress" || invoiceKind === "final";
}

/**
 * The retention of an invoice of `totalIncludingTax` cents at `percent`: null when nothing is withheld (no percentage,
 * a kind that does not withhold, or a total of 0 or less).
 */
export function computeRetention(params: { invoiceKind: string | null | undefined; totalIncludingTax: number; percent: unknown }): { percent: number; amount: number } | null {
  const percent = normaliseRetentionPercent(params.percent);
  const total = Math.round(finite(params.totalIncludingTax));
  if (percent <= 0 || total <= 0 || !withholdsRetention(params.invoiceKind)) return null;
  const amount = Math.min(total, roundCents((total * percent) / 100));
  return amount > 0 ? { percent, amount } : null;
}

/** Amount still withheld on an invoice (0 once released or when there is none), cents. */
export function retainedAmountOf(invoice: { retention?: InvoiceRetention | null } | null | undefined): number {
  const retention = invoice?.retention;
  if (!retention || retention.releasedAt) return 0;
  return Math.max(0, Math.round(finite(retention.amount)));
}

/**
 * What the client has to pay on an invoice now: its total including VAT minus the retention still withheld, cents.
 * Every "amount due" (payment status, online payment, reminders) uses this, so a progress invoice is paid once its net
 * is paid, and the retention becomes due when it is released.
 */
export function payableTotalOf(invoice: { totalIncludingTax?: number | null; retention?: InvoiceRetention | null } | null | undefined): number {
  const total = Math.max(0, Math.round(finite(invoice?.totalIncludingTax)));
  return Math.max(0, total - retainedAmountOf(invoice));
}

/**
 * Totals of a project's retention: withheld now, released, and their sum. Client report 16 Dec 2026: with the
 * project's credit notes, each invoice's retention is reduced in proportion to the TTC credited on it.
 */
export function retentionTotals(
  invoices: ReadonlyArray<{ id?: string; _id?: unknown; totalIncludingTax?: number | null; retention?: InvoiceRetention | null }>,
  creditNotes: ReadonlyArray<{ creditNoteOfInvoiceId?: unknown; totalIncludingTax?: number | null }> = []
): { withheld: number; released: number; total: number } {
  const creditedTtc = creditedIncludingTaxByInvoice(creditNotes);
  let withheld = 0;
  let released = 0;
  for (const invoice of invoices) {
    const key = invoice.id ?? (invoice._id ? String(invoice._id) : "");
    const amount = retentionAfterCredits(finite(invoice.retention?.amount), finite(invoice.totalIncludingTax), key ? creditedTtc.get(key) ?? 0 : 0);
    if (amount === 0) continue;
    if (invoice.retention?.releasedAt) released += amount;
    else withheld += amount;
  }
  return { withheld, released, total: withheld + released };
}
