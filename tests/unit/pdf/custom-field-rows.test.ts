import { describe, expect, it } from "vitest";

import type { CustomFieldDefinitionLike } from "@/lib/custom-fields/constants";
import { buildCustomFieldPdfRows } from "@/lib/custom-fields/pdf";

const def = (overrides: Partial<CustomFieldDefinitionLike> & Pick<CustomFieldDefinitionLike, "key" | "type">): CustomFieldDefinitionLike => ({
  entity: "quote",
  label: { en: overrides.key, fr: overrides.key },
  showOnPdf: true,
  ...overrides,
});

const defs = [
  def({ key: "surface", type: "amount_unit", unit: "m²", order: 2, label: { en: "Surface", fr: "Surface" } }),
  def({ key: "site", type: "text", order: 0, label: { en: "Site", fr: "Chantier" } }),
  def({ key: "internal", type: "text", order: 1, showOnPdf: false }),
  def({ key: "urgent", type: "boolean", order: 3, label: { en: "Urgent", fr: "Urgent" } }),
  def({ key: "old", type: "text", order: 4, archivedAt: new Date(), label: { en: "Old ref", fr: "Ancienne réf." } }),
];

describe("buildCustomFieldPdfRows", () => {
  it("returns showOnPdf rows in definition order, formatted in the locale", () => {
    const rows = buildCustomFieldPdfRows(defs, { site: "Esch", internal: "secret", surface: { value: 12.5, unit: "m²" }, urgent: true, old: "R-1" }, "fr");
    expect(rows).toEqual([
      { label: "Chantier", value: "Esch" },
      { label: "Surface", value: "12,5 m²" },
      { label: "Urgent", value: "Oui" },
      { label: "Ancienne réf.", value: "R-1" },
    ]);
  });

  it("hides fields with showOnPdf=false and empty values", () => {
    expect(buildCustomFieldPdfRows(defs, { internal: "secret", site: "" }, "en")).toEqual([]);
  });

  it("returns nothing without values", () => {
    expect(buildCustomFieldPdfRows(defs, null, "en")).toEqual([]);
    expect(buildCustomFieldPdfRows(defs, undefined, "en")).toEqual([]);
  });

  it("falls back to the English label", () => {
    expect(buildCustomFieldPdfRows([def({ key: "x", type: "text", label: { en: "X", fr: " " } })], { x: "1" }, "fr")).toEqual([{ label: "X", value: "1" }]);
  });
});
