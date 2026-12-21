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

/**
 * Client spec 21 Dec 2026 §4.1: « % libre ». The percentage is free (technical cap RETENTION_MAX_PERCENT); above
 * RETENTION_ADVISED_MAX_PERCENT (the usual legal ceiling) the screens warn, they never block.
 */
export const RETENTION_MAX_PERCENT = 100;
export const RETENTION_ADVISED_MAX_PERCENT = 10;
export const RETENTION_USUAL_PERCENT = 5;
/** §4.1: « durée libre en mois » (1, 2, 6, 12, 24, 36…); technical cap 50 years. */
export const RETENTION_MONTHS_MAX = 600;
export const RETENTION_MODES = ["retention", "bank_guarantee"] as const;
export type RetentionMode = (typeof RETENTION_MODES)[number];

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
export type PayableInvoiceFields = {
  totalIncludingTax?: number | null;
  totalExcludingTax?: number | null;
  retention?: InvoiceRetention | null;
  invoiceKind?: string | null;
  creditedAmountExclTax?: number | null;
  creditedAmountInclTax?: number | null;
};

/**
 * Client report 17 Dec 2026 (I14/I15): TTC already credited on an invoice by its credit notes, cents. Credit notes
 * written since then store it (creditedAmountInclTax); older ones only stored the amount excluding VAT, so it is
 * converted at the invoice's own TTC / HT ratio.
 */
export function creditedInclTaxOf(invoice: PayableInvoiceFields | null | undefined): number {
  const total = Math.max(0, Math.round(finite(invoice?.totalIncludingTax)));
  const stored = Math.round(finite(invoice?.creditedAmountInclTax));
  if (stored > 0) return Math.min(total, stored);
  const creditedExcl = finite(invoice?.creditedAmountExclTax);
  const totalExcl = finite(invoice?.totalExcludingTax);
  if (creditedExcl <= 0 || totalExcl <= 0) return 0;
  return Math.min(total, roundCents((creditedExcl * total) / totalExcl));
}

/**
 * What the client still owes on an invoice before payments: TTC − TTC credited by credit notes − retention still
 * withheld (reduced in proportion to the credit), cents. A credit note itself is never due (0). Client report 17 Dec
 * 2026 (I14/I15): every "reste à payer" (screen, PDF, reminder e-mail, online payment, lists, exports) uses this.
 */
export function payableTotalOf(invoice: PayableInvoiceFields | null | undefined): number {
  if (invoice?.invoiceKind === "credit_note") return 0;
  const total = Math.max(0, Math.round(finite(invoice?.totalIncludingTax)));
  const credited = creditedInclTaxOf(invoice);
  const retained = retainedAmountOf(invoice);
  const retainedAfterCredit = retained > 0 ? retentionAfterCredits(retained, total, credited) : 0;
  return Math.max(0, total - credited - retainedAfterCredit);
}

/** Client report 17 Dec 2026: what is left to pay once `paid` cents are received (never negative). */
export function remainingDueOf(invoice: PayableInvoiceFields | null | undefined, paid: number): number {
  return Math.max(0, payableTotalOf(invoice) - Math.max(0, Math.round(finite(paid))));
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

/** YYYY-MM-DD + `months` calendar months; the 31st of a shorter month becomes its last day (31 Jan + 1 → 28/29 Feb). */
export function addMonthsToDay(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + Math.trunc(months), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date, lastDay));
  return target.toISOString().slice(0, 10);
}

/**
 * Client spec 21 Dec 2026 §4.1: when the retention is released. With a duration in months, the release date is
 * computed from the date of the PV de réception (« à la réception + X mois » until it is signed). Without a duration
 * (schedules set up before), the date typed then stays the release date.
 */
export function retentionReleaseInfo(params: {
  months: number | null | undefined;
  receptionDay: string | null | undefined;
  legacyReleaseDay?: string | null;
}): { releaseDay: string | null; basis: "reception" | "awaitingReception" | "fixedDate" | "none" } {
  const months = typeof params.months === "number" && Number.isFinite(params.months) && params.months >= 0 ? Math.round(params.months) : null;
  if (months !== null) {
    if (params.receptionDay) return { releaseDay: addMonthsToDay(params.receptionDay, months), basis: "reception" };
    return { releaseDay: null, basis: "awaitingReception" };
  }
  if (params.legacyReleaseDay) return { releaseDay: params.legacyReleaseDay, basis: "fixedDate" };
  return { releaseDay: null, basis: "none" };
}

/** §4.1: with a bank guarantee instead of the retention, invoices withhold nothing. */
export function effectiveRetentionPercent(mode: string | null | undefined, percent: unknown): number {
  return mode === "bank_guarantee" ? 0 : normaliseRetentionPercent(percent);
}
