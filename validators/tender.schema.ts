/**
 * M04: tender validators (API + forms). Messages are i18n keys (tenders.validation.*). companyId, createdBy, status,
 * quoteId, rows… are never accepted on create (stripped); the server derives them.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { TENDER_ALLOWED_MIME_TYPES, TENDER_ROW_KINDS, TENDER_STATUSES } from "@/lib/tenders/constants";
import { customFieldsInputSchema } from "@/validators/custom-field.schema";
import { hasAtMostThreeDecimals } from "@/validators/quote.schema";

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
  })
  .strip();

/** GET /api/tenders */
export const tenderListQuerySchema = z
  .object({
    status: z.enum(TENDER_STATUSES, { message: i18nKey("tenders.validation.invalidStatus") }).optional(),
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
    // v3 I24: the row's alerts were checked by a person.
    verified: z.boolean().optional(),
    // Client report B3: option / variant « non comprise dans le total ».
    option: z.boolean().optional(),
    // Client report 18 Dec 2026 B3: « PM » / « Inclus » instead of a price (null clears it).
    mention: z.enum(["pm", "included"]).nullable().optional(),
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
  })
  .strip();

export const resetTenderRowSchema = z.object({ rowId: z.string().trim().min(1).max(64) }).strip();

export const validateTenderSchema = z
  .object({
    clientId: objectId,
    date: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.date({ message: i18nKey("tenders.validation.invalidDate") }).optional()),
    defaultVatRate: z.coerce.number({ message: i18nKey("tenders.validation.vatInvalid") }).min(0, i18nKey("tenders.validation.vatInvalid")).max(100, i18nKey("tenders.validation.vatInvalid")),
    title: optionalText(200, "tenders.validation.titleTooLong"),
    projectId: optionalRef,
    // Client report 17 Dec 2026 B3/B4: who the quote is billed to (the syndic of a copropriété), when not the client.
    billToClientId: optionalRef,
    // Required custom fields of quotes, exactly as on POST /api/quotes (checked by customFieldsForCreate).
    customFields: customFieldsInputSchema,
  })
  .strip();

export type TenderRowInput = z.infer<typeof tenderRowInputSchema>;
export type UpdateTenderRowsInput = z.infer<typeof updateTenderRowsSchema>;
export type ValidateTenderInput = z.infer<typeof validateTenderSchema>;
