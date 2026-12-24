/**
 * M06/F1: the material form mapping (lib/materials/ui-material-form.ts) feeds the SAME schema as POST / PATCH
 * /api/materials: decimals typed "12,5" or "12.5", hidden purchase price never sent, errors on the right field.
 */
import { describe, expect, it } from "vitest";

import { materialFormDefaults, materialFormToBody, type MaterialFormValues } from "@/lib/materials/ui-material-form";
import { createMaterialSchema, updateMaterialSchema } from "@/validators/material.schema";

const values = (patch: Partial<MaterialFormValues> = {}): MaterialFormValues => ({
  name: "Cement 25 kg",
  sku: "",
  unit: "bag",
  category: "",
  description: "",
  defaultSupplierId: "",
  purchasePriceExclTax: "7,50",
  vatRate: "17",
  reorderLevel: "12,5",
  reorderUnit: "base",
  packLabel: "",
  packContent: "",
  wastagePercent: "",
  location: "",
  isActive: true,
  ...patch,
});

describe("materialFormToBody", () => {
  it("creates a valid body with decimals typed the French way", () => {
    const body = materialFormToBody(values(), { canViewCost: true, mode: "create" });
    const parsed = createMaterialSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ name: "Cement 25 kg", unit: "bag", purchasePriceExclTax: 7.5, vatRate: 17, reorderLevel: 12.5, sku: null, defaultSupplierId: null });
    expect(body).not.toHaveProperty("isActive");
  });

  it("never sends the purchase price without the cost right", () => {
    expect(materialFormToBody(values(), { canViewCost: false, mode: "create" })).not.toHaveProperty("purchasePriceExclTax");
  });

  it("empty VAT and price are omitted; empty reorder level means 0", () => {
    const body = materialFormToBody(values({ vatRate: "", purchasePriceExclTax: "", reorderLevel: "" }), { canViewCost: true, mode: "create" });
    expect(body).not.toHaveProperty("vatRate");
    expect(body).not.toHaveProperty("purchasePriceExclTax");
    expect(body.reorderLevel).toBe(0);
  });

  it("unreadable numbers reach the schema as text, so the error lands on that field", () => {
    const parsed = createMaterialSchema.safeParse(materialFormToBody(values({ purchasePriceExclTax: "7,555", reorderLevel: "abc", vatRate: "-1" }), { canViewCost: true, mode: "create" }));
    expect(parsed.success).toBe(false);
    const fields = new Set(parsed.error?.issues.map((issue) => String(issue.path[0])));
    expect(fields).toEqual(new Set(["purchasePriceExclTax", "reorderLevel", "vatRate"]));
  });

  it("required name and unit are reported by the schema", () => {
    const parsed = createMaterialSchema.safeParse(materialFormToBody(values({ name: " ", unit: "" }), { canViewCost: true, mode: "create" }));
    expect(parsed.error?.issues.map((issue) => issue.message).sort()).toEqual(["__i18n__:materials.validation.nameRequired", "__i18n__:materials.validation.unitRequired"]);
  });

  it("edit sends isActive", () => {
    const body = materialFormToBody(values({ isActive: false }), { canViewCost: true, mode: "edit" });
    expect(updateMaterialSchema.parse(body).isActive).toBe(false);
  });
});

describe("materialFormDefaults", () => {
  it("empty form for a new material", () => {
    expect(materialFormDefaults(null, "fr")).toMatchObject({ name: "", vatRate: "", reorderLevel: "", purchasePriceExclTax: "", isActive: true });
  });

  it("prefills an existing material in the user's decimal style; a missing price stays empty", () => {
    const material = { name: "Sand", sku: "S1", unit: "t", category: null, description: null, defaultSupplierId: null, purchasePriceExclTax: 12.5, vatRate: 8, reorderLevel: 0, isActive: false };
    expect(materialFormDefaults(material, "fr")).toMatchObject({ sku: "S1", purchasePriceExclTax: "12,50", vatRate: "8", reorderLevel: "", isActive: false });
    const { purchasePriceExclTax: _hidden, ...withoutPrice } = material;
    void _hidden;
    expect(materialFormDefaults(withoutPrice, "en").purchasePriceExclTax).toBe("");
  });
});
