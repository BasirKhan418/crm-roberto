/**
 * M07/B7: how existing invoice features treat the new invoice kinds (M07 §4.1, B7).
 * - Credit notes (invoiceKind "credit_note") are POSITIVE documents with a NEGATIVE meaning: every revenue / VAT /
 *   KPI / export total counts them negative; they never get reminders, overdue marking, legal recovery, payment
 *   links or a Stripe deposit/checkout.
 * - Advance, progress and final invoices are revenue like any invoice (accounting standard; see
 *   docs/milestones/notes/m07-accounting-notes.md).
 * - A missing invoiceKind means "standard" (documents created before M07).
 * Client-safe (no imports).
 */
export const CREDIT_NOTE_KIND = "credit_note";

/** Mongo filter fragment: every invoice except credit notes (a missing invoiceKind matches). */
export const NOT_CREDIT_NOTE_FILTER = { invoiceKind: { $ne: CREDIT_NOTE_KIND } } as const;

/** Mongo filter fragment: standard invoices only (missing = standard). */
export const STANDARD_KIND_FILTER = { invoiceKind: { $in: [null, "standard"] } } as const;

export function isCreditNote(invoice: { invoiceKind?: string | null } | null | undefined): boolean {
  return invoice?.invoiceKind === CREDIT_NOTE_KIND;
}

export function isStandardInvoice(invoice: { invoiceKind?: string | null } | null | undefined): boolean {
  return !invoice?.invoiceKind || invoice.invoiceKind === "standard";
}

/** +1 for every invoice, −1 for a credit note. */
export function invoiceSign(invoice: { invoiceKind?: string | null } | null | undefined): 1 | -1 {
  return isCreditNote(invoice) ? -1 : 1;
}

/** Mongo expression: `expression` for an invoice, −`expression` for a credit note. */
export function signedByInvoiceKind(expression: unknown): Record<string, unknown> {
  return { $cond: [{ $eq: ["$invoiceKind", CREDIT_NOTE_KIND] }, { $multiply: [-1, expression] }, expression] };
}
