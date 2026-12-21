/**
 * Client spec 21 Dec 2026 §5.1: supplier catalogue articles (manual form + price-list import). Messages are i18n keys
 * (purchasing.validation.*). Money: euros excl. VAT, ≥ 0, at most 4 decimals (supplier price lists often have them).
 */
import { z } from "zod";

import { createI18nKey as key } from "@/lib/i18n/messages";
import { SUPPLIER_CATALOGUE_IMPORT_MAX_ROWS } from "@/lib/purchasing/supplier-catalogue-import";

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, key("purchasing.validation.tooLong")).nullable().optional());

export const supplierPriceSchema = z
  .number({ message: key("purchasing.validation.invalidPrice") })
  .refine((value) => Number.isFinite(value) && value >= 0 && value <= 1_000_000_000 && Math.round(value * 10000) / 10000 === value, { message: key("purchasing.validation.invalidPrice") });

const packagingSchema = z.preprocess(
  (value) => (value && typeof value === "object" && !String((value as { label?: unknown }).label ?? "").trim() ? null : value),
  z
    .object({
      label: z.string().trim().min(1).max(60, key("purchasing.validation.tooLong")),
      contentQty: z.number().positive().max(1_000_000_000).nullable().optional(),
    })
    .nullable()
);

const itemFields = {
  reference: text(80),
  name: z.string().trim().min(1, key("purchasing.validation.nameRequired")).max(300, key("purchasing.validation.tooLong")),
  unit: text(30),
  packaging: packagingSchema.optional(),
  listPriceExclTax: supplierPriceSchema.nullable().optional(),
  category: text(120),
  negotiatedPriceExclTax: supplierPriceSchema.nullable().optional(),
  materialId: z.preprocess(emptyToNull, z.string().regex(/^[0-9a-fA-F]{24}$/, key("purchasing.validation.invalidId")).nullable().optional()),
};

export const supplierCatalogueItemSchema = z.object(itemFields).strip();
export type SupplierCatalogueItemInput = z.infer<typeof supplierCatalogueItemSchema>;
export const updateSupplierCatalogueItemSchema = z.object(itemFields).partial().strip();
export type UpdateSupplierCatalogueItemInput = z.infer<typeof updateSupplierCatalogueItemSchema>;

/** POST …/catalogue/import: the rows the browser read from the file; `dryRun` = preview only. */
export const supplierCatalogueImportSchema = z
  .object({
    dryRun: z.boolean().optional(),
    rows: z
      .array(z.object({ row: z.number().int().min(1).optional(), body: z.record(z.string(), z.unknown()) }))
      .min(1, key("purchasing.validation.importEmpty"))
      .max(SUPPLIER_CATALOGUE_IMPORT_MAX_ROWS, key("purchasing.validation.importTooMany")),
  })
  .strip();
export type SupplierCatalogueImportInput = z.infer<typeof supplierCatalogueImportSchema>;

export const supplierCatalogueListQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(25).transform((value) => Math.min(value, 100)),
  })
  .strip();
