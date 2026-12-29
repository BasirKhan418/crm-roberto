/**
 * Client spec 21 Dec 2026 §5.3: supplier price requests. Messages are i18n keys (purchasing.validation.*).
 * Quantities > 0 (3 decimals), prices euros excl. VAT ≥ 0 (4 decimals), days YYYY-MM-DD.
 */
import { z } from "zod";

import { createI18nKey as key } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";
import { quantitySchema } from "@/validators/material.schema";
import { supplierPriceSchema } from "@/validators/supplier-catalogue.schema";

export const PRICE_REQUEST_ITEMS_MAX = 50;
export const PRICE_REQUEST_SUPPLIERS_MAX = 10;

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, key("purchasing.validation.invalidId"));
const optionalId = z.preprocess(emptyToNull, objectId.nullable().optional());
const day = z.string().trim().refine(isDayString, { message: key("purchasing.validation.invalidDate") });
const optionalDay = z.preprocess(emptyToNull, day.nullable().optional());

export const createPriceRequestSchema = z
  .object({
    projectId: optionalId,
    neededBy: optionalDay,
    items: z
      .array(
        z
          .object({
            materialId: optionalId,
            supplierItemId: optionalId,
            /** UX-25: picked in the company's own catalogue. */
            fromCatalogue: z.boolean().optional(),
            description: z.string().trim().min(1, key("purchasing.validation.descriptionRequired")).max(500, key("purchasing.validation.tooLong")),
            quantity: quantitySchema,
            unit: z.preprocess(emptyToNull, z.string().trim().max(30, key("purchasing.validation.tooLong")).nullable().optional()),
          })
          .strip()
      )
      .min(1, key("purchasing.validation.itemsRequired"))
      .max(PRICE_REQUEST_ITEMS_MAX, key("purchasing.validation.tooManyItems")),
    suppliers: z
      .array(
        z
          .object({
            supplierId: objectId,
            email: z.preprocess(emptyToNull, z.string().trim().toLowerCase().email(key("purchasing.validation.invalidEmail")).nullable().optional()),
          })
          .strip()
      )
      .min(1, key("purchasing.validation.suppliersRequired"))
      .max(PRICE_REQUEST_SUPPLIERS_MAX, key("purchasing.validation.tooManySuppliers")),
    subject: z.preprocess(emptyToNull, z.string().trim().max(300, key("purchasing.validation.tooLong")).nullable().optional()),
    message: z.preprocess(emptyToNull, z.string().trim().max(5000, key("purchasing.validation.tooLong")).nullable().optional()),
  })
  .strip()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.suppliers.forEach((supplier, index) => {
      const id = supplier.supplierId.toLowerCase();
      if (seen.has(id)) ctx.addIssue({ code: "custom", path: ["suppliers", index, "supplierId"], message: key("purchasing.validation.duplicateSupplier") });
      seen.add(id);
    });
  });
export type CreatePriceRequestInput = z.infer<typeof createPriceRequestSchema>;

/** PUT …/suppliers/[supplierId]/offer: the offer checked by the user (read from the PDF or typed in). */
export const offerSchema = z
  .object({
    unitPrices: z.array(supplierPriceSchema.nullable()).max(PRICE_REQUEST_ITEMS_MAX),
    totalExclTax: supplierPriceSchema.nullable().optional(),
    deliveryDate: optionalDay,
    validUntil: optionalDay,
    note: z.preprocess(emptyToNull, z.string().trim().max(1000, key("purchasing.validation.tooLong")).nullable().optional()),
    source: z.enum(["ocr", "manual"]).optional(),
  })
  .strip()
  .refine((value) => value.unitPrices.some((price) => typeof price === "number") || typeof value.totalExclTax === "number", {
    message: key("purchasing.validation.offerEmpty"),
    path: ["unitPrices"],
  });
export type OfferInput = z.infer<typeof offerSchema>;

/** POST …/accept: also send the refusal to the other suppliers (ticked by default), the order's « Livrer à ». */
export const acceptOfferSchema = z
  .object({
    declineOthers: z.boolean().optional(),
    deliveryTarget: z.enum(["depot", "project"]).optional(),
    expectedDeliveryDate: optionalDay,
  })
  .strip();
export type AcceptOfferInput = z.infer<typeof acceptOfferSchema>;

export const declineOfferSchema = z.object({ sendEmail: z.boolean().optional() }).strip();
export type DeclineOfferInput = z.infer<typeof declineOfferSchema>;

export const priceRequestListQuerySchema = z
  .object({
    materialId: objectId.optional(),
    projectId: objectId.optional(),
    status: z.enum(["sent", "accepted", "closed", "cancelled"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();
export type PriceRequestListQuery = z.infer<typeof priceRequestListQuerySchema>;
