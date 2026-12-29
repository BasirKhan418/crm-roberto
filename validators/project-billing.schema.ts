/**
 * M07/B5: project billing (preview / issue / schedule), credit notes and multi-recipient invoice sending.
 * Messages are i18n keys (billing.validation.*, creditNotes.*). Money is integer cents; percents 0–100.
 * Never accepted from a body (unknown keys are stripped, M03-D66): companyId, invoiceKind (derived from `kind`),
 * invoiceNumber, totals, lineItems, progressLines, advanceRecovery, invoicedQuantity, status, paymentToken.
 */
import { z } from "zod";

import { SEND_CC_MAX } from "@/lib/send/recipients";
import { ADVANCE_MODES, ADVANCE_RECOVERY_MODES, CREDIT_NOTE_REASON_MAX, INVOICE_RECIPIENTS_MAX, SCHEDULE_ENTRY_MODES, SCHEDULE_ENTRY_TYPES } from "@/lib/construction/constants";
import { RETENTION_MAX_PERCENT, RETENTION_MODES, RETENTION_MONTHS_MAX } from "@/lib/construction/retention";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";

export const BILLING_KINDS = ["advance", "progress", "final", "full"] as const;
export type BillingKind = (typeof BILLING_KINDS)[number];
// Client spec 21 Dec 2026 §4.1: « nombre d'étapes illimité » (technical cap: 40 years of monthly situations).
export const SCHEDULE_ENTRIES_MAX = 500;
export const CREDIT_NOTE_LINES_MAX = 300;
export const SEND_MESSAGE_MAX = 5000;

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("billing.validation.invalidId"));
const emptyToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const day = z.string().trim().refine(isDayString, { message: i18nKey("billing.validation.invalidDate") });
const email = z.string().trim().toLowerCase().email(i18nKey("billing.validation.invalidEmail")).max(254);
const finiteNumber = z.number({ message: i18nKey("billing.validation.invalidValue") }).finite(i18nKey("billing.validation.invalidValue"));

/** 1–10 distinct addresses (lower-cased). */
export const recipientListSchema = z
  .array(email)
  .min(1, i18nKey("billing.validation.recipientsRequired"))
  .max(INVOICE_RECIPIENTS_MAX, i18nKey("billing.validation.tooManyRecipients"))
  .transform((list) => [...new Set(list)]);
// Client spec 21 Dec 2026 §1.3 (G3): copies are not limited to 10 (technical cap SEND_CC_MAX).
const ccListSchema = z
  .array(email)
  .max(SEND_CC_MAX, i18nKey("billing.validation.tooManyRecipients"))
  .transform((list) => [...new Set(list)]);

const billingFields = {
  kind: z.enum(BILLING_KINDS, { message: i18nKey("billing.validation.invalidKind") }),
  mode: z.enum(ADVANCE_MODES, { message: i18nKey("billing.validation.invalidMode") }).optional(),
  value: finiteNumber.optional(),
  vatRate: finiteNumber.min(0, i18nKey("billing.validation.invalidVatRate")).max(100, i18nKey("billing.validation.invalidVatRate")).optional(),
};

/** advance needs mode + value (percent 0 < v ≤ 100, fixed = cents > 0); progress / final / full take none. */
function refineBilling(data: { kind?: BillingKind; mode?: string; value?: number }, ctx: z.RefinementCtx) {
  if (data.kind !== "advance") return;
  if (!data.mode) ctx.addIssue({ code: "custom", path: ["mode"], message: i18nKey("billing.validation.invalidMode") });
  if (data.value === undefined) ctx.addIssue({ code: "custom", path: ["value"], message: i18nKey("billing.invalidAmount") });
}

export const billingPreviewSchema = z.object(billingFields).strip().superRefine(refineBilling);
export type BillingPreviewInput = z.infer<typeof billingPreviewSchema>;

export const billingIssueSchema = z
  .object({
    ...billingFields,
    // With a schedule entry, kind / mode / value default to the entry's.
    kind: billingFields.kind.optional(),
    date: z.preprocess(emptyToUndefined, day.optional()),
    dueDate: z.preprocess(emptyToUndefined, day.optional()),
    subject: z.preprocess(emptyToNull, z.string().trim().max(200, i18nKey("billing.validation.subjectTooLong")).nullable().optional()),
    notes: z.preprocess(emptyToNull, z.string().trim().max(2000, i18nKey("billing.validation.notesTooLong")).nullable().optional()),
    recipients: recipientListSchema.optional(),
    cc: ccListSchema.optional(),
    message: z.preprocess(emptyToNull, z.string().trim().max(SEND_MESSAGE_MAX, i18nKey("billing.validation.messageTooLong")).nullable().optional()),
    send: z.boolean().optional(),
    scheduleEntryId: objectId.optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (!data.kind && !data.scheduleEntryId) ctx.addIssue({ code: "custom", path: ["kind"], message: i18nKey("billing.validation.invalidKind") });
    if (data.kind) refineBilling(data, ctx);
  });
export type BillingIssueInput = z.infer<typeof billingIssueSchema>;

export const creditNoteSchema = z
  .object({
    amountExclTax: finiteNumber.optional(),
    lines: z
      .array(z.object({ workItemId: objectId, quantity: finiteNumber }).strip())
      .min(1, i18nKey("creditNotes.lineInvalid"))
      .max(CREDIT_NOTE_LINES_MAX, i18nKey("creditNotes.lineInvalid"))
      .optional(),
    reason: z.preprocess(
      (value) => (typeof value === "string" ? value : value === undefined || value === null ? "" : value),
      z.string().trim().min(1, i18nKey("creditNotes.reasonRequired")).max(CREDIT_NOTE_REASON_MAX, i18nKey("creditNotes.reasonTooLong"))
    ),
    /** Client report 27 Dec 2026: notes printed on the credit note (prefilled with the company's default). */
    notes: z.preprocess(emptyToNull, z.string().trim().max(2000, i18nKey("billing.validation.notesTooLong")).nullable().optional()),
  })
  .strip()
  .superRefine((data, ctx) => {
    const byAmount = data.amountExclTax !== undefined;
    const byLines = data.lines !== undefined;
    if (byAmount === byLines) ctx.addIssue({ code: "custom", path: ["amountExclTax"], message: i18nKey("creditNotes.amountOrLines") });
  });
export type CreditNoteInput = z.infer<typeof creditNoteSchema>;

/** M07/F3: POST /api/invoices/[id]/credit-note/preview — the amount / lines of creditNoteSchema, no reason. */
export const creditNotePreviewSchema = z
  .object({
    amountExclTax: creditNoteSchema.shape.amountExclTax,
    lines: creditNoteSchema.shape.lines,
  })
  .strip()
  .superRefine((data, ctx) => {
    if ((data.amountExclTax !== undefined) === (data.lines !== undefined)) {
      ctx.addIssue({ code: "custom", path: ["amountExclTax"], message: i18nKey("creditNotes.amountOrLines") });
    }
  });
export type CreditNotePreviewInput = z.infer<typeof creditNotePreviewSchema>;

const scheduleEntrySchema = z
  .object({
    _id: objectId.optional(),
    type: z.enum(SCHEDULE_ENTRY_TYPES, { message: i18nKey("billing.validation.invalidEntryType") }),
    mode: z.enum(SCHEDULE_ENTRY_MODES, { message: i18nKey("billing.validation.invalidMode") }),
    value: z.preprocess((value) => (value === undefined ? null : value), finiteNumber.nullable()),
    label: z.preprocess(emptyToNull, z.string().trim().max(200, i18nKey("billing.validation.labelTooLong")).nullable().optional()),
    plannedDate: day,
    autoPropose: z.boolean().optional(),
  })
  .strip()
  .superRefine((entry, ctx) => {
    const issue = (path: string, key: string) => ctx.addIssue({ code: "custom", path: [path], message: i18nKey(key) });
    if (entry.type === "progress" || entry.type === "final") {
      if (entry.mode !== "from_progress") issue("mode", "billing.validation.invalidMode");
      if (entry.value !== null) issue("value", "billing.validation.invalidValue");
      return;
    }
    if (entry.type === "fixed" && entry.mode !== "fixed") issue("mode", "billing.validation.invalidMode");
    if (entry.type === "advance" && entry.mode === "from_progress") issue("mode", "billing.validation.invalidMode");
    if (entry.value === null || !(entry.value > 0)) issue("value", "billing.invalidAmount");
    else if (entry.mode === "percent" && entry.value > 100) issue("value", "billing.validation.percentOutOfRange");
    else if (entry.mode === "fixed" && !Number.isInteger(entry.value)) issue("value", "billing.validation.invalidValue");
  });
export type ScheduleEntryInput = z.infer<typeof scheduleEntrySchema>;

export const scheduleUpdateSchema = z
  .object({
    advanceRecoveryMode: z.enum(ADVANCE_RECOVERY_MODES, { message: i18nKey("billing.validation.invalidRecoveryMode") }).optional(),
    entries: z.array(scheduleEntrySchema).max(SCHEDULE_ENTRIES_MAX, i18nKey("billing.validation.tooManyEntries")),
    // Test report C6: retenue de garantie (percent of the amount incl. VAT of each progress / final invoice, 0 = none)
    // and its planned release date. Omitted = unchanged.
    retentionPercent: finiteNumber
      .min(0, i18nKey("billing.validation.invalidRetention"))
      .max(RETENTION_MAX_PERCENT, i18nKey("billing.validation.invalidRetention"))
      .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, { message: i18nKey("billing.validation.invalidRetention") })
      .optional(),
    retentionReleaseDate: z.preprocess(emptyToNull, day.nullable().optional()),
    // Client spec 21 Dec 2026 §4.1: duration in months after the PV de réception (null = none / the date above).
    retentionMonths: z.preprocess(
      (value) => (value === "" ? null : value),
      z.number({ message: i18nKey("billing.validation.invalidRetentionMonths") }).int(i18nKey("billing.validation.invalidRetentionMonths")).min(0, i18nKey("billing.validation.invalidRetentionMonths")).max(RETENTION_MONTHS_MAX, i18nKey("billing.validation.invalidRetentionMonths")).nullable().optional()
    ),
    retentionMode: z.enum(RETENTION_MODES, { message: i18nKey("billing.validation.invalidValue") }).optional(),
    bankGuarantee: z
      .object({
        number: z.preprocess(emptyToNull, z.string().trim().max(120, i18nKey("billing.validation.labelTooLong")).nullable().optional()),
        bank: z.preprocess(emptyToNull, z.string().trim().max(200, i18nKey("billing.validation.labelTooLong")).nullable().optional()),
        amount: z.preprocess((value) => (value === "" ? null : value), finiteNumber.int(i18nKey("billing.validation.invalidValue")).min(0, i18nKey("billing.validation.invalidValue")).nullable().optional()),
        expiryDate: z.preprocess(emptyToNull, day.nullable().optional()),
        documentId: z.preprocess(emptyToNull, objectId.nullable().optional()),
      })
      .strip()
      .nullable()
      .optional(),
  })
  .strip();
export type ScheduleUpdateInput = z.infer<typeof scheduleUpdateSchema>;

/** POST …/billing/retention/request-release: the prepared e-mail asking the client to release the retention (§4.1). */
export const retentionReleaseRequestSchema = z
  .object({
    to: z.string().trim().min(1, i18nKey("sendDialog.errors.toRequired")).max(254),
    cc: z.array(z.string().trim().max(254)).max(SEND_CC_MAX, i18nKey("sendDialog.errors.tooMany")).default([]),
    subject: z.string().trim().min(1, i18nKey("billing.validation.subjectRequired")).max(300, i18nKey("billing.validation.labelTooLong")),
    message: z.string().trim().min(1, i18nKey("billing.validation.messageRequired")).max(SEND_MESSAGE_MAX, i18nKey("billing.validation.labelTooLong")),
  })
  .strip();
export type RetentionReleaseRequestInput = z.infer<typeof retentionReleaseRequestSchema>;

/** POST /api/invoices/[id]/send: the M07 multi-recipient keys (all optional; omitted = the pre-M07 behaviour). */
export const invoiceSendRecipientsSchema = z
  .object({
    to: recipientListSchema.optional(),
    cc: ccListSchema.optional(),
  })
  .strip();
