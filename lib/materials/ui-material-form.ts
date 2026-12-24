/**
 * M06/F1: the material create / edit form (react-hook-form) keeps every field as typed text; this pure mapping turns
 * it into the API body that validators/material.schema.ts then validates (the SAME schema as POST/PATCH
 * /api/materials). Decimal fields accept "12,5" and "12.5". A field that cannot be read as a number is passed on as
 * its text, so the schema reports the error on that field with its own i18n message.
 */
import { parseDecimalInput } from "@/lib/tenders/review-editor";
import { toDecimalText, toPriceText, type UiLocale } from "@/lib/materials/ui-format";

export type MaterialFormValues = {
  name: string;
  sku: string;
  unit: string;
  category: string;
  description: string;
  defaultSupplierId: string;
  purchasePriceExclTax: string;
  vatRate: string;
  reorderLevel: string;
  /** Client spec 21 Dec 2026 §5.2: the minimum is typed in the base unit or in packs. */
  reorderUnit: "base" | "pack";
  packLabel: string;
  packContent: string;
  wastagePercent: string;
  location: string;
  isActive: boolean;
};

export type MaterialLike = {
  name: string;
  sku: string | null;
  unit: string;
  category: string | null;
  description: string | null;
  defaultSupplierId: string | null;
  purchasePriceExclTax?: number | null;
  vatRate: number;
  reorderLevel: number;
  packaging?: { label: string; contentQty: number } | null;
  wastagePercent?: number;
  location?: string | null;
  isActive: boolean;
};

export function materialFormDefaults(material: MaterialLike | null, locale: UiLocale): MaterialFormValues {
  return {
    name: material?.name ?? "",
    sku: material?.sku ?? "",
    unit: material?.unit ?? "",
    category: material?.category ?? "",
    description: material?.description ?? "",
    defaultSupplierId: material?.defaultSupplierId ?? "",
    purchasePriceExclTax: material && typeof material.purchasePriceExclTax === "number" ? toPriceText(material.purchasePriceExclTax, locale) : "",
    vatRate: material ? toDecimalText(material.vatRate, locale) : "",
    reorderLevel: material && material.reorderLevel > 0 ? toDecimalText(material.reorderLevel, locale) : "",
    reorderUnit: "base",
    packLabel: material?.packaging?.label ?? "",
    packContent: material?.packaging?.contentQty ? toDecimalText(material.packaging.contentQty, locale) : "",
    wastagePercent: material?.wastagePercent ? toDecimalText(material.wastagePercent, locale) : "",
    location: material?.location ?? "",
    isActive: material?.isActive ?? true,
  };
}

/** Number of a decimal text: "" → undefined (field omitted), unreadable → the text itself (the schema rejects it). */
function decimalField(text: string, decimals: number): number | string | undefined {
  const value = parseDecimalInput(text, decimals);
  if (value === null) return undefined;
  return value === undefined ? text : value;
}

/**
 * API body of the form. Text fields go as typed (the schema trims them and turns "" into null). The purchase price is
 * left out when the caller cannot see costs (hidden money is not writable, M03-D66). An empty reorder level means
 * "no reorder level" (0). `mode: "create"` leaves out isActive (a new material is active).
 */
export function materialFormToBody(values: MaterialFormValues, options: { canViewCost: boolean; mode: "create" | "edit" }): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: values.name,
    sku: values.sku,
    unit: values.unit,
    category: values.category,
    description: values.description,
    defaultSupplierId: values.defaultSupplierId,
    reorderLevel: decimalField(values.reorderLevel, 3) ?? 0,
    location: values.location,
  };
  // §5.2: optional pack (« Palette » of 24). Label and content go together; both empty = no pack.
  const packContent = decimalField(values.packContent ?? "", 3);
  const packLabel = (values.packLabel ?? "").trim();
  body.packaging = packLabel || packContent !== undefined ? { label: packLabel, contentQty: packContent ?? "" } : null;
  const wastage = decimalField(values.wastagePercent ?? "", 2);
  body.wastagePercent = wastage ?? 0;
  // A minimum typed in packs is stored in the base unit (stock is always counted in the base unit).
  if (values.reorderUnit === "pack" && typeof body.reorderLevel === "number" && typeof packContent === "number" && packContent > 0) {
    body.reorderLevel = Math.round(body.reorderLevel * packContent * 1000) / 1000;
  }
  const vat = decimalField(values.vatRate, 2);
  if (vat !== undefined) body.vatRate = vat;
  if (options.canViewCost) {
    const price = decimalField(values.purchasePriceExclTax, 2);
    if (price !== undefined) body.purchasePriceExclTax = price;
  }
  if (options.mode === "edit") body.isActive = values.isActive;
  return body;
}
