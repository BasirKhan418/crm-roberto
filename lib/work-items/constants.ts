/**
 * M04/B6: work items of a project (client-safe). Created 1:1 from the accepted quote's lines (subtotal rows are
 * display-only and skipped). Money fields are integer cents like quotes and invoices (M04-D27).
 */
export const WORK_ITEM_KINDS = ["item", "section", "note"] as const;
export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];

export const WORK_ITEM_STATUSES = ["not_started", "in_progress", "done", "removed"] as const;
export type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number];

/** Money keys of a work item: removed from every payload without projectFinancials:view (never zeroed). */
export const WORK_ITEM_FINANCIAL_KEYS = ["unitPriceExcludingTax", "vatRate", "contractAmountExcludingTax"] as const;

/** Max length of the field-staff instructions of a work item. */
export const WORK_ITEM_INSTRUCTIONS_MAX = 4000;
