/**
 * M07 constants (client-safe): progress, amendments, project billing, completion reports.
 * Money everywhere in M07 is integer cents, like quotes, invoices, payments and work items (M04-D27, M07-D1).
 */

// ── Work items (M07 §4.1 additions) ─────────────────────────────────────────
// "manual" (test report C4): added by hand to a project created without a quote; part of the original contract.
export const WORK_ITEM_SOURCES = ["quote", "amendment", "manual"] as const;
export type WorkItemSource = (typeof WORK_ITEM_SOURCES)[number];

// ── Progress ────────────────────────────────────────────────────────────────
export const PROGRESS_MODES = ["percent", "quantity"] as const;
export type ProgressMode = (typeof PROGRESS_MODES)[number];
export const PROGRESS_NOTE_MAX = 1000;
/** A manager may backdate a progress entry by at most this many days (M07/B3). */
export const PROGRESS_BACKDATE_MAX_DAYS = 30;
export const PROGRESS_BATCH_MAX = 300;

// ── Amendments ──────────────────────────────────────────────────────────────
export const AMENDMENT_PARENT_TYPES = ["project"] as const;
export const AMENDMENT_ORIGINS = ["field_report", "customer_request", "manager"] as const;
export const AMENDMENT_STATUSES = ["reported", "draft", "sent", "accepted", "refused", "cancelled", "expired"] as const;
export type AmendmentStatus = (typeof AMENDMENT_STATUSES)[number];
export const AMENDMENT_LINE_ACTIONS = ["add", "remove", "modify_quantity"] as const;
export type AmendmentLineAction = (typeof AMENDMENT_LINE_ACTIONS)[number];
export const AMENDMENT_DECISIONS = ["accepted", "refused"] as const;
export const AMENDMENT_TITLE_MAX = 200;
export const AMENDMENT_DESCRIPTION_MAX = 5000;
/** Default numbering pattern (Counter "amendment:<Luxembourg year>", M07/B1). */
export const DEFAULT_AMENDMENT_NUMBERING_PATTERN = "AVN-{YYYY}-{SEQ:3}";

// ── Invoices (M07 §4.1 additions; INVOICE_STATUS / PAYMENT_TYPE untouched) ──
export const INVOICE_KINDS = ["standard", "advance", "progress", "final", "credit_note"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
/** Missing invoiceKind = "standard" (documents created before M07). */
export const STANDARD_INVOICE_KIND_FILTER = { $in: [null, "standard"] } as const;
export const CREDIT_NOTE_REASON_MAX = 1000;
/** Default numbering pattern of credit notes (Counter "creditNote:<Luxembourg year>", M07/B1). */
export const DEFAULT_CREDIT_NOTE_NUMBERING_PATTERN = "AV-{YYYY}-{SEQ:3}";
export const INVOICE_RECIPIENTS_MAX = 10;

// ── Invoice schedule ────────────────────────────────────────────────────────
export const ADVANCE_RECOVERY_MODES = ["prorata", "final"] as const;
export type AdvanceRecoveryMode = (typeof ADVANCE_RECOVERY_MODES)[number];
export const SCHEDULE_ENTRY_TYPES = ["advance", "progress", "final", "fixed"] as const;
export const SCHEDULE_ENTRY_MODES = ["percent", "fixed", "from_progress"] as const;
// Client report 18 Dec 2026 (B5): "closed" = still open when the final invoice (the balance) was issued; nothing is
// left to invoice for it (« Clôturée (solde émis) »).
export const SCHEDULE_ENTRY_STATUSES = ["planned", "proposed", "issued", "skipped", "closed"] as const;
export type ScheduleEntryStatus = (typeof SCHEDULE_ENTRY_STATUSES)[number];
export const ADVANCE_MODES = ["percent", "fixed"] as const;

// ── Completion reports ──────────────────────────────────────────────────────
export const COMPLETION_STATUSES = ["draft", "sent", "signed", "refused", "superseded"] as const;
export type CompletionStatus = (typeof COMPLETION_STATUSES)[number];
export const COMPLETION_SIGNATURE_METHODS = ["onsite", "remote"] as const;
export const COMPLETION_TEXT_MAX = 5000;
export const COMPLETION_MEDIA_MAX = 60;
export const COMPLETION_PDF_PHOTOS_MAX = 24;

// ── Company billing settings defaults (CompanySettings.billing) ─────────────
export const DEFAULT_BILLING_SETTINGS = {
  advanceRecoveryMode: "prorata" as AdvanceRecoveryMode,
  allowProgressOverrun: false,
  hideAmountsOnCompletion: false,
  amendmentValidityDays: 30,
  completionLinkValidityDays: 14,
};
