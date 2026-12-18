/**
 * Client report 18 Dec 2026 (I15): ONE definition of the invoice buckets and ONE totals calculation (server-only).
 * The cards at the top of the invoices page (GET /api/invoices/kpis), the tabs and their counters, the list and the
 * totals under it (GET /api/invoices), and the CSV export all use the filters and the aggregation below, so they
 * cannot disagree:
 *   - a credit note counts NEGATIVE in HT / VAT / TTC, is in no payment bucket and has nothing to pay;
 *   - an invoice entirely cancelled by credit notes is « Annulée par avoir »: neither paid, unpaid nor late;
 *   - late = not fully paid and due before today (an invoice due today is not late yet);
 *   - a draft is not an issued invoice: it has its own tab and is in no amount.
 */
import type { PipelineStage } from "mongoose";

import Payment from "@/db/models/Payment";
import { CREDIT_NOTE_KIND, NOT_CREDIT_NOTE_FILTER, signedByInvoiceKind } from "@/lib/invoices/kind";
import { getStartOfToday } from "@/lib/invoices/overdue";
import { creditedInclTaxExpression, payableTotalExpression } from "@/lib/invoices/payable-expression";

export type InvoiceBucket = "all" | "draft" | "unpaid" | "partial_paid" | "paid" | "overdue";

const num = (field: string) => ({ $ifNull: [field, 0] });

/** Not entirely cancelled by credit notes (a credit note itself never matches a payment bucket anyway). */
const NOT_FULLY_CREDITED = {
  $expr: { $or: [{ $lte: [num("$totalIncludingTax"), 0] }, { $lt: [creditedInclTaxExpression(), { $max: [0, num("$totalIncludingTax")] }] }] },
};

/**
 * MongoDB filter of one bucket. `includePartial`: "unpaid" also holds partially paid invoices (the « Impayées » card
 * and tab). `excludeOverdue`: unpaid / partially paid invoices that are late are only in "overdue".
 */
export function invoiceBucketFilter(
  bucket: InvoiceBucket,
  options: { includePartial?: boolean; excludeOverdue?: boolean; now?: Date } = {}
): Record<string, unknown> {
  const todayStart = getStartOfToday(options.now ?? new Date());
  const notLate = { $or: [{ dueDate: null }, { dueDate: { $exists: false } }, { dueDate: { $gte: todayStart } }] };
  switch (bucket) {
    case "draft":
      return { status: "draft" };
    case "paid":
      return { $and: [{ status: "paid" }, NOT_CREDIT_NOTE_FILTER, NOT_FULLY_CREDITED] };
    case "overdue":
      return {
        $and: [
          NOT_CREDIT_NOTE_FILTER,
          NOT_FULLY_CREDITED,
          { $or: [{ status: "overdue" }, { status: { $in: ["unpaid", "partial_paid"] }, dueDate: { $ne: null, $lt: todayStart } }] },
        ],
      };
    case "partial_paid":
      return { $and: [{ status: "partial_paid" }, NOT_CREDIT_NOTE_FILTER, NOT_FULLY_CREDITED, ...(options.excludeOverdue ? [notLate] : [])] };
    case "unpaid":
      return {
        $and: [
          { status: options.includePartial ? { $in: ["unpaid", "partial_paid"] } : "unpaid" },
          NOT_CREDIT_NOTE_FILTER,
          NOT_FULLY_CREDITED,
          ...(options.excludeOverdue ? [notLate] : []),
        ],
      };
    default:
      // Every document of the list: drafts, invoices and credit notes.
      return { status: { $in: ["draft", "unpaid", "partial_paid", "paid", "overdue"] } };
  }
}

/** TTC of an invoice once its credit notes are deducted (what the invoice is really worth), never negative. */
export function netOfCreditsExpression(): Record<string, unknown> {
  return { $max: [0, { $subtract: [{ $max: [0, num("$totalIncludingTax")] }, creditedInclTaxExpression()] }] };
}

/** Adds `paidTTC` (succeeded payments) and `remainingTTC` (still owed, never negative, 0 for a credit note). */
export function remainingAmountStages(): PipelineStage.FacetPipelineStage[] {
  return [
    {
      $lookup: {
        from: Payment.collection.name,
        let: { invoiceId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$invoiceId", "$$invoiceId"] }, status: "succeeded" } },
          { $group: { _id: null, paid: { $sum: "$amount" } } },
        ],
        as: "paidRows",
      },
    },
    {
      $set: {
        paidTTC: { $cond: [{ $eq: ["$invoiceKind", CREDIT_NOTE_KIND] }, 0, { $max: [0, { $ifNull: [{ $first: "$paidRows.paid" }, 0] }] }] },
      },
    },
    { $set: { remainingTTC: { $max: [0, { $subtract: [payableTotalExpression(), "$paidTTC"] }] } } },
  ];
}

export interface InvoiceMoneyTotals {
  /** Issued documents in the totals (invoices and credit notes; drafts excluded). */
  documents: number;
  /** Issued invoices (credit notes and drafts excluded). */
  invoices: number;
  totalHT: number;
  totalVat: number;
  totalTTC: number;
  totalPaid: number;
  totalDue: number;
}

export const EMPTY_INVOICE_TOTALS: InvoiceMoneyTotals = { documents: 0, invoices: 0, totalHT: 0, totalVat: 0, totalTTC: 0, totalPaid: 0, totalDue: 0 };

/** One $group over issued documents: signed HT / VAT / TTC, payments received and what is still owed. */
export function invoiceTotalsStages(): PipelineStage.FacetPipelineStage[] {
  return [
    { $match: { status: { $ne: "draft" } } },
    ...remainingAmountStages(),
    {
      $group: {
        _id: null,
        documents: { $sum: 1 },
        invoices: { $sum: { $cond: [{ $eq: ["$invoiceKind", CREDIT_NOTE_KIND] }, 0, 1] } },
        totalHT: { $sum: signedByInvoiceKind(num("$totalExcludingTax")) },
        totalVat: { $sum: signedByInvoiceKind(num("$totalVat")) },
        totalTTC: { $sum: signedByInvoiceKind(num("$totalIncludingTax")) },
        totalPaid: { $sum: "$paidTTC" },
        totalDue: { $sum: "$remainingTTC" },
      },
    },
  ];
}

export function readInvoiceTotals(row: Partial<InvoiceMoneyTotals> | null | undefined): InvoiceMoneyTotals {
  const value = (key: keyof InvoiceMoneyTotals) => Math.round(Number(row?.[key] ?? 0) || 0);
  return {
    documents: value("documents"),
    invoices: value("invoices"),
    totalHT: value("totalHT"),
    totalVat: value("totalVat"),
    totalTTC: value("totalTTC"),
    totalPaid: value("totalPaid"),
    totalDue: value("totalDue"),
  };
}
