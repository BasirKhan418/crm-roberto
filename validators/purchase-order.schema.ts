/**
 * M06/B4: purchase orders (API + forms). Messages are i18n keys (purchaseOrders.validation.*, materials.validation.*).
 * Never accepted from a body: companyId, number (allocated once at creation), status (transitions only through the
 * action routes), totals (recomputed per line server-side), receivedQty, requestedBy / submittedBy / approvedBy,
 * sentAt / sentTo / pdfStorageKey, receipts, riskFlags, deletedAt (unknown keys are stripped).
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { PURCHASE_ORDER_NOTES_MAX, PURCHASE_ORDER_STATUSES } from "@/lib/materials/constants";
import { isDayString } from "@/lib/planning/constants";
import { materialObjectId, moneySchema, quantitySchema, vatRateSchema } from "@/validators/material.schema";

export const PURCHASE_ORDER_LINES_MAX = 100;
export const PURCHASE_ORDER_RECIPIENTS_MAX = 10;
export const PURCHASE_ORDER_REASON_MAX = 500;
export const PURCHASE_ORDER_ADDRESS_MAX = 500;
export const PURCHASE_ORDER_MESSAGE_MAX = 2000;

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("purchaseOrders.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const day = z.string().trim().refine(isDayString, { message: i18nKey("materials.validation.invalidDate") });
const optionalText = (max: number, key: string) => z.preprocess(emptyToNull, z.string().trim().max(max, i18nKey(key)).nullable().optional());

const lineSchema = z
  .object({
    materialId: materialObjectId,
    requirementId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    quantity: quantitySchema,
    unitPriceExclTax: moneySchema.optional(),
    vatRate: vatRateSchema.optional(),
    description: optionalText(300, "purchaseOrders.validation.descriptionTooLong"),
    unit: optionalText(20, "purchaseOrders.validation.unitTooLong"),
  })
  .strip();
export type PurchaseOrderLineInput = z.infer<typeof lineSchema>;

const lines = z.array(lineSchema).min(1, i18nKey("purchaseOrders.validation.linesRequired")).max(PURCHASE_ORDER_LINES_MAX, i18nKey("purchaseOrders.validation.tooManyLines"));

const orderFields = {
  supplierId: objectId,
  projectId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  lines,
  expectedDeliveryDate: z.preprocess(emptyToNull, day.nullable().optional()),
  deliveryAddress: optionalText(PURCHASE_ORDER_ADDRESS_MAX, "purchaseOrders.validation.addressTooLong"),
  /** Client spec 21 Dec 2026 §5.4 « Livrer à »: the depot or the site (projectId). Default: site when a project is set. */
  deliveryTarget: z.enum(["depot", "project"], { message: i18nKey("purchaseOrders.validation.invalidDeliveryTarget") }).optional(),
  notes: optionalText(PURCHASE_ORDER_NOTES_MAX, "purchaseOrders.validation.notesTooLong"),
};

export const createPurchaseOrderSchema = z.object(orderFields).strip();
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

/** Draft only; `lines` replaces every line. */
export const updatePurchaseOrderSchema = z.object(orderFields).partial().strip();
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const purchaseOrderListQuerySchema = z
  .object({
    status: z.enum(PURCHASE_ORDER_STATUSES, { message: i18nKey("materials.validation.invalidStatus") }).optional(),
    supplierId: objectId.optional(),
    projectId: objectId.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();
export type PurchaseOrderListQuery = z.infer<typeof purchaseOrderListQuerySchema>;

export const fromShortagesSchema = z
  .object({
    projectId: objectId,
    requirementIds: z.array(objectId).min(1, i18nKey("purchaseOrders.validation.requirementsRequired")).max(200).optional(),
  })
  .strip();
export type FromShortagesInput = z.infer<typeof fromShortagesSchema>;

/** reject / cancel / close-short. */
export const reasonSchema = z
  .object({
    reason: z.string().trim().min(1, i18nKey("purchaseOrders.validation.reasonRequired")).max(PURCHASE_ORDER_REASON_MAX, i18nKey("purchaseOrders.validation.reasonTooLong")),
  })
  .strip();
export type ReasonInput = z.infer<typeof reasonSchema>;

export const sendPurchaseOrderSchema = z
  .object({
    recipients: z
      .array(z.string().trim().toLowerCase().email(i18nKey("purchaseOrders.validation.invalidEmail")))
      .min(1, i18nKey("purchaseOrders.validation.invalidEmail"))
      .max(PURCHASE_ORDER_RECIPIENTS_MAX, i18nKey("purchaseOrders.validation.tooManyRecipients"))
      .optional(),
    /** Client spec 21 Dec 2026 §1.3/§5.4: shared send window — one main recipient + Cc (wins over `recipients`). */
    to: z.string().trim().toLowerCase().email(i18nKey("purchaseOrders.validation.invalidEmail")).optional(),
    cc: z.array(z.string().trim().toLowerCase().email(i18nKey("purchaseOrders.validation.invalidEmail"))).max(50).optional(),
    subject: optionalText(300, "purchaseOrders.validation.messageTooLong"),
    message: optionalText(PURCHASE_ORDER_MESSAGE_MAX, "purchaseOrders.validation.messageTooLong"),
    resend: z.boolean().optional(),
    /** Client report 27 Dec 2026 UX-21: « Valider et envoyer » — approve the draft / submitted order first (manage). */
    validate: z.boolean().optional(),
  })
  .strip();
export type SendPurchaseOrderInput = z.infer<typeof sendPurchaseOrderSchema>;

export const receiptSchema = z
  .object({
    /** Optional client id of the delivery: sending the same receipt twice records it once. */
    receiptId: objectId.optional(),
    lines: z
      .array(z.object({ lineId: objectId, quantity: quantitySchema }).strip())
      .min(1, i18nKey("purchaseOrders.validation.linesRequired"))
      .max(PURCHASE_ORDER_LINES_MAX, i18nKey("purchaseOrders.validation.tooManyLines")),
    note: optionalText(500, "purchaseOrders.validation.notesTooLong"),
    deliveryNoteMediaId: objectId.optional(),
    allowOverDelivery: z.boolean().optional(),
  })
  .strip();
export type ReceiptInput = z.infer<typeof receiptSchema>;
