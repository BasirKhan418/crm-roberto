/** Test report v3 I6: a material's unit is a unit (not "30"), and the category field suggests known categories. */
import { describe, expect, it } from "vitest";

import { materialCategoryOptions } from "@/lib/materials/categories";
import { createMaterialSchema } from "@/validators/material.schema";

describe("material unit", () => {
  it.each(["30", "12,5", " 4.25 "])("refuses the quantity %j typed as a unit", (unit) => {
    const parsed = createMaterialSchema.safeParse({ name: "Membrane", unit });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain("materials.validation.unitIsQuantity");
  });

  it.each(["m²", "rouleau", "sac 25 kg", "kg"])("accepts the unit %j", (unit) => {
    expect(createMaterialSchema.safeParse({ name: "Membrane", unit }).success).toBe(true);
  });
});

describe("materialCategoryOptions", () => {
  it("puts the company's categories first (most used), then common ones it has not used", () => {
    const options = materialCategoryOptions("fr", ["Isolation", "Étanchéité", " étanchéité ", null, ""]);
    expect(options.slice(0, 2)).toEqual(["Étanchéité", "Isolation"]);
    expect(options.filter((label) => label.toLowerCase() === "étanchéité")).toHaveLength(1);
    expect(options).toContain("Couverture");
  });
});
