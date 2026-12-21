/**
 * M07/B4: amendments (API + forms). Messages are i18n keys (amendments.validation.*).
 * Never accepted from a body (unknown keys are stripped, so mass assignment is ignored): companyId, projectId (path),
 * status (transitions only through the action routes), number (allocated at the first send), totals,
 * contractTotalsBefore / After, signing.*, sentAt / sentTo, pdf keys, appliedAt, createdBy, reportedBy, deletedAt.
 * Line totals are always recomputed server-side (applyAmendment, lib/construction/project-finance.ts); remove /
 * modify lines always use the work item's own price and VAT (M07-D9). Money is integer cents (M07-D1).
 */
import { z } from "zod";

import { SEND_CC_MAX } from "@/lib/send/recipients";

import { AMENDMENT_DESCRIPTION_MAX, AMENDMENT_LINE_ACTIONS, AMENDMENT_STATUSES, AMENDMENT_TITLE_MAX } from "@/lib/construction/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";

export const AMENDMENT_LINES_MAX = 200;
export const AMENDMENT_MEDIA_MAX = 30;
export const AMENDMENT_SUGGESTED_LINES_MAX = 50;
export const AMENDMENT_RECIPIENTS_MAX = 10;
export const AMENDMENT_MESSAGE_MAX = 2000;
export const AMENDMENT_REASON_MAX = 2000;
export const AMENDMENT_SIGNER_MAX = 200;
/** A 300 KB PNG is ≈ 400 KB of base64; anything longer is refused before decoding (parseSignatureDataUrl). */
export const AMENDMENT_SIGNATURE_DATA_URL_MAX = 420_000;

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("amendments.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

function decimal(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return value;
  return Number(text);
}

const title = z.string({ message: i18nKey("amendments.validation.titleRequired") }).trim().min(1, i18nKey("amendments.validation.titleRequired")).max(AMENDMENT_TITLE_MAX, i18nKey("amendments.validation.titleTooLong"));
const description = z.preprocess(emptyToNull, z.string().trim().max(AMENDMENT_DESCRIPTION_MAX, i18nKey("amendments.validation.descriptionTooLong")).nullable().optional());
const day = z.string().trim().refine(isDayString, { message: i18nKey("amendments.validation.invalidDate") });
const mediaIds = z.array(objectId).max(AMENDMENT_MEDIA_MAX, i18nKey("amendments.validation.tooManyMedia"));
const quantity = z.preprocess(decimal, z.number({ message: i18nKey("amendments.validation.invalidQuantity") }).finite(i18nKey("amendments.validation.invalidQuantity")).min(-1_000_000_000, i18nKey("amendments.validation.invalidQuantity")).max(1_000_000_000, i18nKey("amendments.validation.invalidQuantity")));

export const amendmentLineSchema = z
  .object({
    action: z.enum(AMENDMENT_LINE_ACTIONS, { message: i18nKey("amendments.validation.invalidAction") }),
    workItemId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    number: z.preprocess(emptyToNull, z.string().trim().max(40, i18nKey("amendments.validation.numberTooLong")).nullable().optional()),
    description: z.preprocess(emptyToNull, z.string().trim().max(4000, i18nKey("amendments.validation.descriptionTooLong")).nullable().optional()),
    unit: z.preprocess(emptyToNull, z.string().trim().max(20, i18nKey("amendments.validation.unitTooLong")).nullable().optional()),
    quantityDelta: quantity,
    /** Cents (add lines only; remove / modify lines use the work item's price). */
    unitPriceExclTax: z.number({ message: i18nKey("amendments.validation.invalidPrice") }).int(i18nKey("amendments.validation.invalidPrice")).min(0, i18nKey("amendments.validation.invalidPrice")).max(100_000_000_000, i18nKey("amendments.validation.invalidPrice")).optional(),
    vatRate: z.number({ message: i18nKey("amendments.validation.invalidVatRate") }).min(0, i18nKey("amendments.validation.invalidVatRate")).max(100, i18nKey("amendments.validation.invalidVatRate")).optional(),
  })
  .strip()
  .superRefine((line, context) => {
    if (line.action === "add") {
      if (!line.description) context.addIssue({ code: "custom", path: ["description"], message: i18nKey("amendments.validation.descriptionRequired") });
      if (!(line.quantityDelta > 0)) context.addIssue({ code: "custom", path: ["quantityDelta"], message: i18nKey("amendments.validation.addQuantityPositive") });
    } else {
      if (!line.workItemId) context.addIssue({ code: "custom", path: ["workItemId"], message: i18nKey("amendments.validation.workItemRequired") });
      if (line.quantityDelta === 0) context.addIssue({ code: "custom", path: ["quantityDelta"], message: i18nKey("amendments.validation.invalidQuantity") });
      if (line.action === "remove" && line.quantityDelta > 0) context.addIssue({ code: "custom", path: ["quantityDelta"], message: i18nKey("amendments.validation.removeQuantityNegative") });
    }
  });
export type AmendmentLineBody = z.infer<typeof amendmentLineSchema>;

const lines = z.array(amendmentLineSchema).max(AMENDMENT_LINES_MAX, i18nKey("amendments.validation.tooManyLines"));

export const reportAmendmentSchema = z
  .object({
    title,
    description,
    mediaIds: mediaIds.optional(),
    suggestedLines: z
      .array(
        z
          .object({
            description: z.string({ message: i18nKey("amendments.validation.descriptionRequired") }).trim().min(1, i18nKey("amendments.validation.descriptionRequired")).max(4000, i18nKey("amendments.validation.descriptionTooLong")),
            unit: z.preprocess(emptyToNull, z.string().trim().max(20, i18nKey("amendments.validation.unitTooLong")).nullable().optional()),
            quantity: z.preprocess((value) => decimal(emptyToNull(value)), z.number({ message: i18nKey("amendments.validation.invalidQuantity") }).finite().min(0, i18nKey("amendments.validation.invalidQuantity")).max(1_000_000_000, i18nKey("amendments.validation.invalidQuantity")).nullable().optional()),
            // Client spec 21 Dec 2026 §3.4: price excl. VAT in cents (kept only from a caller who may see prices),
            // the catalogue item it came from, and the contract line it extends (an overrun).
            unitPriceExclTax: z.number({ message: i18nKey("amendments.validation.invalidPrice") }).int(i18nKey("amendments.validation.invalidPrice")).min(0, i18nKey("amendments.validation.invalidPrice")).max(100_000_000_000, i18nKey("amendments.validation.invalidPrice")).nullable().optional(),
            catalogueItemId: z.preprocess(emptyToNull, objectId.nullable().optional()),
            workItemId: z.preprocess(emptyToNull, objectId.nullable().optional()),
          })
          .strip()
      )
      .max(AMENDMENT_SUGGESTED_LINES_MAX, i18nKey("amendments.validation.tooManyLines"))
      .optional(),
  })
  .strip();
export type ReportAmendmentInput = z.infer<typeof reportAmendmentSchema>;

export const createAmendmentSchema = z
  .object({
    title,
    description,
    origin: z.enum(["customer_request", "manager"], { message: i18nKey("amendments.validation.invalidOrigin") }).optional(),
    lines: lines.optional(),
    validUntil: z.preprocess(emptyToNull, day.nullable().optional()),
    reportMediaIds: mediaIds.optional(),
  })
  .strip();
export type CreateAmendmentInput = z.infer<typeof createAmendmentSchema>;

/** reported | draft only; `lines` replaces every line. */
export const updateAmendmentSchema = z
  .object({
    title: title.optional(),
    description,
    lines: lines.optional(),
    validUntil: z.preprocess(emptyToNull, day.nullable().optional()),
    reportMediaIds: mediaIds.optional(),
  })
  .strip();
export type UpdateAmendmentInput = z.infer<typeof updateAmendmentSchema>;

export const sendAmendmentSchema = z
  .object({
    recipients: z
      .array(z.string().trim().toLowerCase().email(i18nKey("amendments.validation.invalidEmail")))
      .min(1, i18nKey("amendments.validation.recipientsRequired"))
      .max(AMENDMENT_RECIPIENTS_MAX, i18nKey("amendments.validation.tooManyRecipients"))
      .optional(),
    // Client spec 21 Dec 2026 §1.3 (G3): copies (PDF only, no signing link); `recipients[0]` is the main recipient.
    cc: z.array(z.string().trim().toLowerCase().email(i18nKey("amendments.validation.invalidEmail"))).max(SEND_CC_MAX, i18nKey("amendments.validation.tooManyRecipients")).optional(),
    message: z.preprocess(emptyToNull, z.string().trim().max(AMENDMENT_MESSAGE_MAX, i18nKey("amendments.validation.messageTooLong")).nullable().optional()),
    validUntil: z.preprocess(emptyToNull, day.nullable().optional()),
  })
  .strip();
export type SendAmendmentInput = z.infer<typeof sendAmendmentSchema>;

export const amendmentListQuerySchema = z
  .object({
    status: z.enum(AMENDMENT_STATUSES, { message: i18nKey("amendments.validation.invalidStatus") }).optional(),
    page: z.coerce.number({ message: i18nKey("amendments.validation.invalidPage") }).int(i18nKey("amendments.validation.invalidPage")).min(1, i18nKey("amendments.validation.invalidPage")).max(100_000, i18nKey("amendments.validation.invalidPage")).default(1),
    limit: z.coerce.number({ message: i18nKey("amendments.validation.invalidLimit") }).int(i18nKey("amendments.validation.invalidLimit")).min(1, i18nKey("amendments.validation.invalidLimit")).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();
export type AmendmentListQuery = z.infer<typeof amendmentListQuerySchema>;

// ── public link ─────────────────────────────────────────────────────────────

export const publicAcceptAmendmentSchema = z
  .object({
    signerName: z.string({ message: i18nKey("amendments.validation.signerRequired") }).trim().min(1, i18nKey("amendments.validation.signerRequired")).max(AMENDMENT_SIGNER_MAX, i18nKey("amendments.validation.signerTooLong")),
    signatureDataUrl: z.string({ message: i18nKey("amendments.public.invalidSignature") }).max(AMENDMENT_SIGNATURE_DATA_URL_MAX, i18nKey("amendments.public.invalidSignature")),
  })
  .strip();
export type PublicAcceptAmendmentInput = z.infer<typeof publicAcceptAmendmentSchema>;

export const publicRefuseAmendmentSchema = z
  .object({
    reason: z.string({ message: i18nKey("amendments.validation.reasonRequired") }).trim().min(1, i18nKey("amendments.validation.reasonRequired")).max(AMENDMENT_REASON_MAX, i18nKey("amendments.validation.reasonTooLong")),
  })
  .strip();
export type PublicRefuseAmendmentInput = z.infer<typeof publicRefuseAmendmentSchema>;
