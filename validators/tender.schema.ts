/**
 * M04: tender validators (API + forms). Messages are i18n keys (tenders.validation.*). companyId, createdBy, status,
 * quoteId, rows… are never accepted on create (stripped); the server derives them.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { TENDER_ALLOWED_MIME_TYPES, TENDER_ROW_KINDS, TENDER_STATUSES } from "@/lib/tenders/constants";
import {
  TENDER_ACCEPT_CHANNELS,
  TENDER_ATTACHMENT_KINDS,
  TENDER_ATTACHMENT_MAX_BYTES,
  TENDER_ATTACHMENT_MIME_TYPES,
  TENDER_ATTACHMENTS_MAX,
  TENDER_CC_MAX,
  TENDER_RESPONSE_STATUSES,
} from "@/lib/tenders/response";
import { SEND_CC_MAX } from "@/lib/send/recipients";
import { TENDER_ZONE_KINDS, TENDER_ZONES_MAX } from "@/lib/tenders/zones";
import { customFieldsInputSchema } from "@/validators/custom-field.schema";
import { hasAtMostThreeDecimals, quoteTermsFields, refineQuoteTerms } from "@/validators/quote.schema";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("tenders.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const optionalRef = z.preprocess(emptyToNull, objectId.nullable().optional());

const fileName = z
  .string({ message: i18nKey("tenders.validation.fileNameRequired") })
  .trim()
  .min(1, i18nKey("tenders.validation.fileNameRequired"))
  .max(255, i18nKey("tenders.validation.fileNameTooLong"));
const mimeType = z
  .string({ message: i18nKey("tenders.validation.fileTypeNotAllowed") })
  .trim()
  .toLowerCase()
  .pipe(z.enum(TENDER_ALLOWED_MIME_TYPES, { message: i18nKey("tenders.validation.fileTypeNotAllowed") }));
const sizeBytes = z.coerce
  .number({ message: i18nKey("tenders.validation.sizeRequired") })
  .int(i18nKey("tenders.validation.sizeRequired"))
  .positive(i18nKey("tenders.validation.sizeRequired"));

/** POST /api/tenders/upload-presign */
export const tenderPresignSchema = z.object({ fileName, mimeType, sizeBytes }).strip();

// ── Client spec 21 Dec 2026 §2.2: information typed at import ─────────────────

const email = z.string().trim().toLowerCase().email(i18nKey("tenderResponse.validation.invalidEmail")).max(254);
const optionalEmail = z.preprocess(emptyToNull, email.nullable().optional());
const optionalShort = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, i18nKey("tenderResponse.validation.textTooLong")).nullable().optional());
const optionalDay = z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, i18nKey("tenderResponse.validation.invalidDate")).nullable().optional());

export const tenderResponseInfoSchema = z
  .object({
    senderEmail: optionalEmail,
    senderName: optionalShort(120),
    senderPhone: optionalShort(40),
    senderClientId: optionalRef,
    senderSupplierId: optionalRef,
    ccEmails: z
      .array(email)
      .max(TENDER_CC_MAX, i18nKey("tenderResponse.validation.tooManyCc"))
      .refine((list) => new Set(list).size === list.length, i18nKey("tenderResponse.validation.duplicateEmail"))
      .optional(),
    contact: z
      .object({ name: optionalShort(120), email: optionalEmail, phone: optionalShort(40) })
      .strip()
      .optional(),
    projectReference: optionalShort(120),
    siteLocation: optionalShort(200),
    lot: optionalShort(120),
    submissionDeadline: optionalDay,
    plannedStartDate: optionalDay,
  })
  .strip();
export type TenderResponseInfoInput = z.infer<typeof tenderResponseInfoSchema>;

/** An attachment uploaded with the tender (plans, specifications, datasheets). */
export const tenderAttachmentInputSchema = z
  .object({
    storageKey: z.string().trim().min(1).max(1024),
    fileName,
    mimeType: z.string().trim().toLowerCase().pipe(z.enum(TENDER_ATTACHMENT_MIME_TYPES, { message: i18nKey("tenders.validation.fileTypeNotAllowed") })),
    sizeBytes: sizeBytes.max(TENDER_ATTACHMENT_MAX_BYTES, i18nKey("validation.fileTooLarge")),
    kind: z.enum(TENDER_ATTACHMENT_KINDS).optional(),
    rowId: z.preprocess(emptyToNull, z.string().trim().max(64).nullable().optional()),
  })
  .strip();
export type TenderAttachmentInput = z.infer<typeof tenderAttachmentInputSchema>;

/** POST /api/tenders/upload-presign with purpose "attachment". */
export const tenderAttachmentPresignSchema = z
  .object({
    purpose: z.literal("attachment"),
    fileName,
    mimeType: tenderAttachmentInputSchema.shape.mimeType,
    sizeBytes: tenderAttachmentInputSchema.shape.sizeBytes,
  })
  .strip();

/** PATCH /api/tenders/[id]: title, client, project and the §2.2 information (all optional). */
export const updateTenderInfoSchema = z
  .object({
    title: z.string().trim().min(1, i18nKey("tenders.validation.titleRequired")).max(200, i18nKey("tenders.validation.titleTooLong")).optional(),
    clientId: optionalRef,
    projectId: optionalRef,
    response: tenderResponseInfoSchema.optional(),
  })
  .strip();
export type UpdateTenderInfoInput = z.infer<typeof updateTenderInfoSchema>;

/** POST /api/tenders/[id]/attachments */
export const addTenderAttachmentsSchema = z.object({ attachments: z.array(tenderAttachmentInputSchema).min(1).max(TENDER_ATTACHMENTS_MAX) }).strip();

/** POST /api/tenders/[id]/response-status (§2.5): manual status moves, acceptance and refusal. */
export const tenderResponseStatusSchema = z
  .object({
    status: z.enum(TENDER_RESPONSE_STATUSES, { message: i18nKey("tenders.validation.invalidStatus") }),
    reason: z.preprocess(emptyToNull, z.string().trim().max(2000, i18nKey("tenderResponse.validation.textTooLong")).nullable().optional()),
    acceptance: z
      .object({
        channel: z.enum(TENDER_ACCEPT_CHANNELS, { message: i18nKey("tenderResponse.validation.acceptChannelRequired") }),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, i18nKey("tenderResponse.validation.invalidDate")),
        contactName: optionalShort(120),
        // Client report 28 Dec 2026: what is asked depends on how the answer came (phone, e-mail, on site, order).
        contactPhone: optionalShort(40),
        contactEmail: optionalShort(254),
        location: optionalShort(300),
        orderReference: optionalShort(120),
        note: optionalShort(2000),
        attachment: tenderAttachmentInputSchema.nullable().optional(),
      })
      .strip()
      .optional(),
  })
  .strip()
  .superRefine((input, context) => {
    if (input.status === "accepted" && !input.acceptance) {
      context.addIssue({ code: "custom", path: ["acceptance", "channel"], message: i18nKey("tenderResponse.validation.acceptChannelRequired") });
    }
  });
export type TenderResponseStatusInput = z.infer<typeof tenderResponseStatusSchema>;

/** POST /api/tenders: registers an uploaded original and queues its extraction. */
export const createTenderSchema = z
  .object({
    title: z
      .string({ message: i18nKey("tenders.validation.titleRequired") })
      .trim()
      .min(1, i18nKey("tenders.validation.titleRequired"))
      .max(200, i18nKey("tenders.validation.titleTooLong")),
    storageKey: z
      .string({ message: i18nKey("tenders.validation.storageKeyRequired") })
      .trim()
      .min(1, i18nKey("tenders.validation.storageKeyRequired"))
      .max(1024),
    fileName,
    mimeType,
    sizeBytes,
    clientId: optionalRef,
    projectId: optionalRef,
    // Client spec 21 Dec 2026 §2.2.
    response: tenderResponseInfoSchema.optional(),
    attachments: z.array(tenderAttachmentInputSchema).max(TENDER_ATTACHMENTS_MAX).optional(),
  })
  .strip();

/** GET /api/tenders */
export const tenderListQuerySchema = z
  .object({
    status: z.enum(TENDER_STATUSES, { message: i18nKey("tenders.validation.invalidStatus") }).optional(),
    /** Client report 28 Dec 2026 BUG-02: within « review », the tenders with lines left to check, or with none. */
    check: z.enum(["to_check", "checked"], { message: i18nKey("tenders.validation.invalidStatus") }).optional(),
    clientId: objectId.optional(),
    projectId: objectId.optional(),
    search: z.string().trim().max(100, i18nKey("tenders.validation.searchTooLong")).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();

export type TenderPresignInput = z.infer<typeof tenderPresignSchema>;
export type CreateTenderInput = z.infer<typeof createTenderSchema>;
export type TenderListQuery = z.infer<typeof tenderListQuerySchema>;

/** URLSearchParams → plain object (empty values dropped). */
export function tenderListQueryInput(params: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    if (value !== "") input[key] = value;
  }
  return input;
}

// ── review (M04/B5) ──────────────────────────────────────────────────────────

const optionalText = (max: number, key: string) => z.preprocess(emptyToNull, z.string().trim().max(max, i18nKey(key)).nullable().optional());
const optionalNumber = z.preprocess(
  (value) => (value === "" || value === undefined ? null : typeof value === "string" ? Number(value.replace(",", ".")) : value),
  z.number({ message: i18nKey("tenders.validation.invalidNumber") }).nullable().optional()
);

/** One row of PATCH /api/tenders/[id]/rows (the whole ordered list is sent). */
export const tenderRowInputSchema = z
  .object({
    rowId: z.string().trim().min(1).max(64),
    kind: z.enum(TENDER_ROW_KINDS, { message: i18nKey("tenders.validation.invalidKind") }),
    number: optionalText(40, "tenders.validation.numberTooLong"),
    description: z
      .string({ message: i18nKey("tenders.validation.descriptionRequired") })
      .trim()
      .min(1, i18nKey("tenders.validation.descriptionRequired"))
      .max(4000, i18nKey("tenders.validation.descriptionTooLong")),
    unit: optionalText(20, "tenders.validation.unitTooLong"),
    quantity: optionalNumber.refine((value) => value === null || value === undefined || (value >= 0 && hasAtMostThreeDecimals(value)), {
      message: i18nKey("tenders.validation.quantityInvalid"),
    }),
    // M04-D20: integer cents, like quote lines (the review screen converts the euros typed by the user).
    // Client report B3: negative only for an option (a « moins-value » variant), checked below.
    unitPriceExcludingTax: optionalNumber.refine((value) => value === null || value === undefined || Number.isInteger(value), {
      message: i18nKey("tenders.validation.priceInvalid"),
    }),
    vatRate: optionalNumber.refine((value) => value === null || value === undefined || (value >= 0 && value <= 100), {
      message: i18nKey("tenders.validation.vatInvalid"),
    }),
    hidden: z.boolean().optional(),
    // Client report 24 Dec 2026 §3: hidden because the user took the line out of the offer.
    deleted: z.boolean().optional(),
    // v3 I24: the row's alerts were checked by a person.
    verified: z.boolean().optional(),
    // Client report B3: option / variant « non comprise dans le total ».
    option: z.boolean().optional(),
    // Client report 18 Dec 2026 B3: « PM » / « Inclus » instead of a price (null clears it).
    mention: z.enum(["pm", "included"]).nullable().optional(),
    // Client spec 21 Dec 2026 §2.4: « Variante » (an option) and « Marque et produit proposé ».
    variant: z.boolean().optional(),
    proposedProduct: z.string().trim().max(300, i18nKey("tenderResponse.validation.productTooLong")).nullable().optional(),
  })
  .strip()
  .superRefine((row, context) => {
    if (typeof row.unitPriceExcludingTax === "number" && row.unitPriceExcludingTax < 0 && !row.option) {
      context.addIssue({ code: "custom", path: ["unitPriceExcludingTax"], message: i18nKey("tenders.validation.priceInvalid") });
    }
  });

export const updateTenderRowsSchema = z
  .object({
    rows: z.array(tenderRowInputSchema).max(5000, i18nKey("tenders.validation.tooManyRows")),
    baseUpdatedAt: z.coerce.date({ message: i18nKey("tenders.validation.baseUpdatedAtRequired") }),
    // Client report 24 Dec 2026 P1-05: « Cette offre a déjà été envoyée… Modifier les prix ? » → Modifier.
    confirmSentChange: z.boolean().optional(),
  })
  .strip();

export const resetTenderRowSchema = z.object({ rowId: z.string().trim().min(1).max(64) }).strip();

export const validateTenderSchema = z
  .object({
    clientId: objectId,
    date: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.date({ message: i18nKey("tenderResponse.validation.invalidDate") }).optional()),
    defaultVatRate: z.coerce.number({ message: i18nKey("tenders.validation.vatInvalid") }).min(0, i18nKey("tenders.validation.vatInvalid")).max(100, i18nKey("tenders.validation.vatInvalid")),
    title: optionalText(200, "tenders.validation.titleTooLong"),
    projectId: optionalRef,
    // Client report 17 Dec 2026 B3/B4: who the quote is billed to (the syndic of a copropriété), when not the client.
    billToClientId: optionalRef,
    // Client report 28 Dec 2026: the terms are set before the quote exists (an accepted quote is locked). Left out =
    // what the document and the company defaults say.
    paymentTerms: z.preprocess(emptyToNull, z.string().trim().max(500, i18nKey("validation.paymentTermsMax500")).nullable().optional()),
    paymentSchedule: quoteTermsFields.paymentSchedule,
    retentionPercent: quoteTermsFields.retentionPercent,
    retentionMonths: quoteTermsFields.retentionMonths,
    /** An accepted offer can also give a draft, completed in the editor and accepted later. */
    asDraft: z.boolean().optional(),
    // Required custom fields of quotes, exactly as on POST /api/quotes (checked by customFieldsForCreate).
    customFields: customFieldsInputSchema,
  })
  .strip()
  .superRefine(refineQuoteTerms);

export type TenderRowInput = z.infer<typeof tenderRowInputSchema>;
export type UpdateTenderRowsInput = z.infer<typeof updateTenderRowsSchema>;
export type ValidateTenderInput = z.infer<typeof validateTenderSchema>;

// ── Client spec 21 Dec 2026 §2.4: the response screen ─────────────────────────────────────────────────────────

const zoneBox = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]);

/** PUT /api/tenders/[id]/zones: the whole zone list (moved, resized, added or removed by the user). */
export const tenderZonesSchema = z
  .object({
    zones: z
      .array(
        z
          .object({
            zoneId: z.string().trim().min(1).max(64),
            rowId: z.string().trim().min(1).max(64).nullable(),
            kind: z.enum(TENDER_ZONE_KINDS, { message: i18nKey("tenderResponse.validation.zoneKind") }),
            page: z.number().int().min(1).max(5000),
            bbox: zoneBox.refine(([, , width, height]) => width > 0 && height > 0, { message: i18nKey("tenderResponse.validation.zoneBox") }),
            userPlaced: z.boolean().default(true),
            fontSize: z.number().min(4).max(24).nullable().default(null),
            text: z.preprocess(emptyToNull, z.string().trim().max(300).nullable().default(null)),
          })
          .strip()
      )
      .max(TENDER_ZONES_MAX, i18nKey("tenderResponse.validation.tooManyZones")),
  })
  .strip()
  .superRefine((input, context) => {
    const seen = new Set<string>();
    input.zones.forEach((zone, index) => {
      if (seen.has(zone.zoneId)) context.addIssue({ code: "custom", path: ["zones", index, "zoneId"], message: i18nKey("tenderResponse.validation.zoneDuplicate") });
      seen.add(zone.zoneId);
      if (zone.kind !== "free_text" && zone.kind !== "carry_forward" && zone.kind !== "carried" && zone.kind !== "total" && !zone.rowId) {
        context.addIssue({ code: "custom", path: ["zones", index, "rowId"], message: i18nKey("tenderResponse.validation.zoneRowRequired") });
      }
    });
  });

/** PUT /api/tenders/[id]/pricing: global percentage (discount < 0, mark-up > 0), VAT and the cover letter terms. */
export const tenderPricingSettingsSchema = z
  .object({
    /** P1-05: the user confirmed a change of prices already sent to the client. */
    confirmSentChange: z.boolean().optional(),
    adjustmentPercent: z.number({ message: i18nKey("tenderResponse.validation.percentInvalid") }).min(-100, i18nKey("tenderResponse.validation.percentInvalid")).max(1000, i18nKey("tenderResponse.validation.percentInvalid")).optional(),
    vatRate: z.number({ message: i18nKey("tenders.validation.vatInvalid") }).min(0, i18nKey("tenders.validation.vatInvalid")).max(100, i18nKey("tenders.validation.vatInvalid")).optional(),
    validityDays: z.number({ message: i18nKey("tenderResponse.validation.validityInvalid") }).int(i18nKey("tenderResponse.validation.validityInvalid")).min(1, i18nKey("tenderResponse.validation.validityInvalid")).max(730, i18nKey("tenderResponse.validation.validityInvalid")).optional(),
    leadTime: z.preprocess(emptyToNull, z.string().trim().max(300, i18nKey("tenderResponse.validation.textTooLong")).nullable().optional()),
    reservations: z.preprocess(emptyToNull, z.string().trim().max(4000, i18nKey("tenderResponse.validation.textTooLong")).nullable().optional()),
    // Client report 28 Dec 2026: who signs the offer letter (null = the person who makes the letter).
    signatoryName: z.preprocess(emptyToNull, z.string().trim().max(120, i18nKey("tenderResponse.validation.textTooLong")).nullable().optional()),
    signatoryTitle: z.preprocess(emptyToNull, z.string().trim().max(120, i18nKey("tenderResponse.validation.textTooLong")).nullable().optional()),
  })
  .strip();

/** POST /api/tenders/[id]/answer: the e-mail to the general contractor and the files chosen. */
export const tenderAnswerSchema = z
  .object({
    to: z.string().trim().min(1, i18nKey("sendDialog.errors.toRequired")).max(254),
    cc: z.array(z.string().trim().max(254)).max(SEND_CC_MAX, i18nKey("sendDialog.errors.tooMany")).default([]),
    subject: z.string().trim().min(1, i18nKey("tenderResponse.validation.subjectRequired")).max(300, i18nKey("tenderResponse.validation.textTooLong")),
    message: z.string().trim().min(1, i18nKey("tenderResponse.validation.messageRequired")).max(10000, i18nKey("tenderResponse.validation.textTooLong")),
    attachments: z
      .object({
        pricedFile: z.boolean().default(true),
        offerLetter: z.boolean().default(true),
        attachmentIds: z.array(z.string().trim().min(1).max(64)).max(TENDER_ATTACHMENTS_MAX).default([]),
        companyDocumentIds: z.array(objectId).max(30).default([]),
      })
      .strip(),
  })
  .strip();

export type TenderZonesInput = z.infer<typeof tenderZonesSchema>;
export type TenderPricingSettingsInput = z.infer<typeof tenderPricingSettingsSchema>;
export type TenderAnswerInput = z.infer<typeof tenderAnswerSchema>;
