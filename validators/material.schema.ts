/**
 * M06/B3: materials, stock movements and project material requirements (API + forms). Messages are i18n keys
 * (materials.validation.*). Never accepted from a body: companyId, stock caches (stockOnHand / stockReserved, only the
 * ledger writes them), requirement quantities other than requiredQty (reserved / ordered / received / consumed),
 * status, createdBy / performedBy, deletedAt (unknown keys are stripped).
 * Quantities: > 0 with at most 3 decimals (1.2345 → 400 on the field). Money: euros, ≥ 0, at most 2 decimals.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import {
  MATERIAL_CATEGORY_MAX,
  MATERIAL_DESCRIPTION_MAX,
  MATERIAL_NAME_MAX,
  MATERIAL_REQUIREMENT_NOTES_MAX,
  MATERIAL_REQUIREMENT_STATUSES,
  MATERIAL_SKU_MAX,
  MATERIAL_UNIT_MAX,
  STOCK_MOVEMENT_NOTE_MAX,
  STOCK_MOVEMENT_TYPES,
} from "@/lib/materials/constants";
import { hasAtMostThreeDecimals } from "@/lib/materials/ledger-rules";
import { roundMoney } from "@/lib/money";
import { isDayString } from "@/lib/planning/constants";
import { looksLikeQuantity } from "@/lib/units/catalog";

/** Largest quantity / amount accepted (keeps sums far from float trouble). */
export const MATERIAL_MAX_QUANTITY = 1_000_000_000;
export const MATERIAL_MAX_AMOUNT = 1_000_000_000;
export const FROM_WORK_ITEMS_MAX = 200;
export const FROM_WORK_ITEMS_RATIOS_MAX = 50;

export const materialObjectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("materials.validation.invalidId"));
const nullableObjectId = z.preprocess((value) => (value === "" ? null : value), materialObjectId.nullable());
const day = z.string().trim().refine(isDayString, { message: i18nKey("materials.validation.invalidDate") });
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

/** > 0, at most 3 decimals. */
export const quantitySchema = z
  .number({ message: i18nKey("materials.validation.invalidQuantity") })
  .refine((value) => value > 0 && value <= MATERIAL_MAX_QUANTITY && hasAtMostThreeDecimals(value), { message: i18nKey("materials.validation.invalidQuantity") });

/** Signed (≠ 0), at most 3 decimals: stock adjustments only. */
export const signedQuantitySchema = z
  .number({ message: i18nKey("materials.validation.invalidQuantity") })
  .refine((value) => value !== 0 && Math.abs(value) <= MATERIAL_MAX_QUANTITY && hasAtMostThreeDecimals(value), { message: i18nKey("materials.validation.invalidQuantity") });

/** ≥ 0 (reorder level). */
const nonNegativeQuantity = z
  .number({ message: i18nKey("materials.validation.invalidQuantity") })
  .refine((value) => value >= 0 && value <= MATERIAL_MAX_QUANTITY && hasAtMostThreeDecimals(value), { message: i18nKey("materials.validation.invalidQuantity") });

/** Euros, ≥ 0, at most 2 decimals. */
export const moneySchema = z
  .number({ message: i18nKey("materials.validation.invalidAmount") })
  .refine((value) => Number.isFinite(value) && value >= 0 && value <= MATERIAL_MAX_AMOUNT && roundMoney(value) === value, { message: i18nKey("materials.validation.invalidAmount") });

export const vatRateSchema = z
  .number({ message: i18nKey("materials.validation.invalidVatRate") })
  .refine((value) => Number.isFinite(value) && value >= 0 && value <= 100 && roundMoney(value) === value, { message: i18nKey("materials.validation.invalidVatRate") });

const optionalText = (max: number, key: string) => z.preprocess(emptyToNull, z.string().trim().max(max, i18nKey(key)).nullable().optional());

const materialFields = {
  sku: optionalText(MATERIAL_SKU_MAX, "materials.validation.skuTooLong"),
  name: z.string().trim().min(1, i18nKey("materials.validation.nameRequired")).max(MATERIAL_NAME_MAX, i18nKey("materials.validation.nameTooLong")),
  description: optionalText(MATERIAL_DESCRIPTION_MAX, "materials.validation.descriptionTooLong"),
  // Test report v3 I6: "30" typed in the unit field is a quantity, not a unit.
  unit: z
    .string()
    .trim()
    .min(1, i18nKey("materials.validation.unitRequired"))
    .max(MATERIAL_UNIT_MAX, i18nKey("materials.validation.unitTooLong"))
    .refine((value) => !looksLikeQuantity(value), i18nKey("materials.validation.unitIsQuantity")),
  category: optionalText(MATERIAL_CATEGORY_MAX, "materials.validation.categoryTooLong"),
  catalogueItemId: nullableObjectId.optional(),
  defaultSupplierId: nullableObjectId.optional(),
  purchasePriceExclTax: moneySchema.optional(),
  vatRate: vatRateSchema.optional(),
  reorderLevel: nonNegativeQuantity.optional(),
  isActive: z.boolean({ message: i18nKey("materials.validation.invalidBoolean") }).optional(),
  /** Client spec 21 Dec 2026 §5.2: optional pack (« palette » of 24…), wastage % for purchases, depot location. */
  packaging: z
    .preprocess(
      // Label and content both empty = no pack; one without the other is reported on that field.
      (value) => {
        if (!value || typeof value !== "object") return value;
        const pack = value as { label?: unknown; contentQty?: unknown };
        const noLabel = !String(pack.label ?? "").trim();
        const noContent = pack.contentQty === undefined || pack.contentQty === null || pack.contentQty === "";
        return noLabel && noContent ? null : value;
      },
      z
        .object({
          label: z.string().trim().min(1, i18nKey("materials.validation.packLabelRequired")).max(40, i18nKey("materials.validation.packLabelTooLong")),
          contentQty: quantitySchema,
        })
        .nullable()
    )
    .optional(),
  wastagePercent: z
    .number({ message: i18nKey("materials.validation.invalidWastage") })
    .refine((value) => Number.isFinite(value) && value >= 0 && value <= 100 && roundMoney(value) === value, { message: i18nKey("materials.validation.invalidWastage") })
    .optional(),
  location: optionalText(120, "materials.validation.locationTooLong"),
};

export const createMaterialSchema = z.object(materialFields).strip();
export type CreateMaterialInput = z.infer<typeof createMaterialSchema>;

export const updateMaterialSchema = z.object(materialFields).partial().strip();
export type UpdateMaterialInput = z.infer<typeof updateMaterialSchema>;

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100));
const booleanParam = z.enum(["true", "false"]).transform((value) => value === "true");

export const materialListQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    category: z.string().trim().max(MATERIAL_CATEGORY_MAX).optional(),
    supplierId: materialObjectId.optional(),
    isActive: booleanParam.optional(),
    lowStock: booleanParam.optional(),
    /** §5.1: « filtrer et trier par fournisseur et par catégorie ». */
    sort: z.enum(["name", "supplier", "category", "available"]).optional(),
    page,
    limit,
  })
  .strip();
export type MaterialListQuery = z.infer<typeof materialListQuerySchema>;

export const movementListQuerySchema = z
  .object({
    type: z.enum(STOCK_MOVEMENT_TYPES, { message: i18nKey("materials.validation.invalidMovementType") }).optional(),
    page,
    limit,
  })
  .strip();
export type MovementListQuery = z.infer<typeof movementListQuerySchema>;

export const adjustStockSchema = z
  .object({
    quantity: signedQuantitySchema,
    unitInput: z.enum(["base", "pack"]).optional(),
    reason: z.string().trim().min(1, i18nKey("materials.validation.reasonRequired")).max(STOCK_MOVEMENT_NOTE_MAX, i18nKey("materials.validation.noteTooLong")),
  })
  .strip();
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

export const receiveStockSchema = z
  .object({
    quantity: quantitySchema,
    /** §5.2: the quantity is typed in packs (« 3 palettes ») or in the base unit (default). */
    unitInput: z.enum(["base", "pack"]).optional(),
    unitCostExclTax: moneySchema.optional(),
    note: optionalText(STOCK_MOVEMENT_NOTE_MAX, "materials.validation.noteTooLong"),
  })
  .strip();
export type ReceiveStockInput = z.infer<typeof receiveStockSchema>;

// ── requirements ─────────────────────────────────────────────────────────────

export const createRequirementSchema = z
  .object({
    materialId: materialObjectId,
    requiredQty: quantitySchema,
    workItemId: nullableObjectId.optional(),
    neededBy: z.preprocess(emptyToNull, day.nullable().optional()),
    notes: optionalText(MATERIAL_REQUIREMENT_NOTES_MAX, "materials.validation.notesTooLong"),
  })
  .strip();
export type CreateRequirementInput = z.infer<typeof createRequirementSchema>;

/** The material of a requirement never changes (delete and create again). */
export const updateRequirementSchema = z
  .object({
    requiredQty: quantitySchema.optional(),
    workItemId: nullableObjectId.optional(),
    neededBy: z.preprocess(emptyToNull, day.nullable().optional()),
    notes: optionalText(MATERIAL_REQUIREMENT_NOTES_MAX, "materials.validation.notesTooLong"),
  })
  .strip();
export type UpdateRequirementInput = z.infer<typeof updateRequirementSchema>;

export const requirementListQuerySchema = z
  .object({
    status: z.enum(MATERIAL_REQUIREMENT_STATUSES, { message: i18nKey("materials.validation.invalidStatus") }).optional(),
    page,
    limit,
  })
  .strip();
export type RequirementListQuery = z.infer<typeof requirementListQuerySchema>;

/** quantity omitted → min(available, required − reserved − consumed). */
export const reserveSchema = z.object({ quantity: quantitySchema.optional() }).strip();
export type ReserveInput = z.infer<typeof reserveSchema>;

export const releaseSchema = z.object({ quantity: quantitySchema }).strip();
export type ReleaseInput = z.infer<typeof releaseSchema>;

export const consumeSchema = z
  .object({
    quantity: quantitySchema,
    note: optionalText(STOCK_MOVEMENT_NOTE_MAX, "materials.validation.noteTooLong"),
    mediaId: materialObjectId.optional(),
  })
  .strip();
export type ConsumeInput = z.infer<typeof consumeSchema>;

export const fromWorkItemsSchema = z
  .object({
    workItemIds: z.array(materialObjectId).min(1, i18nKey("materials.validation.workItemsRequired")).max(FROM_WORK_ITEMS_MAX, i18nKey("materials.validation.tooManyWorkItems")),
    ratios: z
      .array(z.object({ materialId: materialObjectId, qtyPerUnit: quantitySchema }).strip())
      .min(1, i18nKey("materials.validation.ratiosRequired"))
      .max(FROM_WORK_ITEMS_RATIOS_MAX, i18nKey("materials.validation.tooManyRatios")),
    neededBy: z.preprocess(emptyToNull, day.nullable().optional()),
  })
  .strip();
export type FromWorkItemsInput = z.infer<typeof fromWorkItemsSchema>;
