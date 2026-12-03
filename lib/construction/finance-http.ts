/**
 * M07: one mapping of FinanceError codes (lib/construction/project-finance.ts) to HTTP status + i18n message key, so
 * every M07 route answers the same way: input errors 400, state conflicts 409. Server routes send
 * { success: false, message: createI18nKey(messageKey), code, details? }.
 */
import type { FinanceErrorCode } from "@/lib/construction/project-finance";

export type FinanceErrorContext = "progress" | "amendments" | "billing" | "creditNotes";

const MAP: Record<FinanceErrorCode, { status: 400 | 409; key: string | ((context: FinanceErrorContext) => string) }> = {
  PERCENT_OUT_OF_RANGE: { status: 400, key: "progress.percentOutOfRange" },
  QUANTITY_NEGATIVE: { status: 400, key: (context) => (context === "amendments" ? "amendments.quantityNegative" : "progress.quantityNegative") },
  OVERRUN_NOT_ALLOWED: { status: 400, key: "progress.overrunNotAllowed" },
  BELOW_INVOICED: { status: 409, key: "progress.belowInvoiced" },
  INVALID_AMOUNT: { status: 400, key: "billing.invalidAmount" },
  ADVANCE_EXCEEDS_CONTRACT: { status: 409, key: "billing.advanceExceedsContract" },
  NOTHING_TO_INVOICE: { status: 409, key: "billing.nothingToInvoice" },
  CREDIT_EXCEEDS_INVOICE: { status: 409, key: "creditNotes.exceedsInvoice" },
  CREDIT_LINE_INVALID: { status: 400, key: "creditNotes.lineInvalid" },
  WORKITEM_NOT_FOUND: { status: 400, key: (context) => (context === "progress" ? "progress.workItemNotFound" : "amendments.workItemNotFound") },
  WORKITEM_REMOVED: { status: 409, key: (context) => (context === "progress" ? "progress.workItemRemoved" : "amendments.workItemRemoved") },
  WORKITEM_NOT_BILLABLE: { status: 400, key: "amendments.workItemNotBillable" },
  REMOVAL_EXCEEDS_UNINVOICED: { status: 409, key: "amendments.removalExceedsUninvoiced" },
  AMENDMENT_EMPTY: { status: 409, key: "amendments.empty" },
};

export function financeErrorHttp(code: FinanceErrorCode, context: FinanceErrorContext): { status: 400 | 409; messageKey: string } {
  const entry = MAP[code];
  return { status: entry.status, messageKey: typeof entry.key === "function" ? entry.key(context) : entry.key };
}
