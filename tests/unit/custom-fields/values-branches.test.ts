/**
 * M02/T1: the defensive branches of lib/custom-fields/values.ts (missing options / units, malformed
 * definitions or stored data). Together with values.test.ts and filters.test.ts: 100 % branch coverage.
 */
import { describe, expect, it } from "vitest";

import type { CustomFieldDefinitionLike } from "@/lib/custom-fields/constants";
import { allowedUnitsOf, buildCustomFieldFilter, buildValueSchema, formatCustomValue, optionLabel } from "@/lib/custom-fields/values";

const def = (overrides: Partial<CustomFieldDefinitionLike> & Pick<CustomFieldDefinitionLike, "key" | "type">): CustomFieldDefinitionLike => ({
  entity: "client",
  label: { en: overrides.key, fr: overrides.key },
  ...overrides,
});

/** A definition whose type is not one of the 6 known types (corrupt row). */
const unknownType = { ...def({ key: "weird", type: "text" }), type: "colour" } as unknown as CustomFieldDefinitionLike;

describe("list definitions without options", () => {
  const bare = def({ key: "segment", type: "list" });

  it("accepts no value and rejects any option", () => {
    expect(buildValueSchema([bare]).safeParse({}).success).toBe(true);
    expect(buildValueSchema([bare]).safeParse({ segment: "pro" }).success).toBe(false);
  });

  it("labels fall back to the stored value", () => {
    expect(optionLabel(bare, "pro", "fr")).toBe("pro");
  });

  it("filters reject every value", () => {
    expect(buildCustomFieldFilter(bare, { eq: "pro" })).toEqual({ ok: false, message: expect.any(String) });
  });
});

describe("existing list values", () => {
  const list = def({
    key: "segment",
    type: "list",
    options: [
      { value: "pro", label: { en: "Pro", fr: "Pro" } },
      { value: "old", label: { en: "Old", fr: "Ancien" }, archived: true },
    ],
  });

  it("an unknown stored value does not make itself allowed", () => {
    expect(buildValueSchema([list], { segment: "ghost" }).safeParse({ segment: "ghost" }).success).toBe(false);
  });

  it("a stored archived value stays allowed", () => {
    expect(buildValueSchema([list], { segment: "old" }).safeParse({ segment: "old" }).success).toBe(true);
  });
});

describe("amount + unit without unit configuration", () => {
  const bare = def({ key: "surface", type: "amount_unit" });

  it("has no allowed unit", () => {
    expect(allowedUnitsOf(bare)).toEqual([]);
  });

  it("stores an empty unit when neither the value nor the definition has one", () => {
    const parsed = buildValueSchema([bare]).safeParse({ surface: { value: 3 } });
    expect(parsed.success && parsed.data.surface).toEqual({ value: 3, unit: "" });
  });

  it("falls back to the first allowed unit when there is no default unit", () => {
    const withAllowed = def({ key: "surface", type: "amount_unit", allowedUnits: ["ha", "m2"] });
    const parsed = buildValueSchema([withAllowed]).safeParse({ surface: { value: 3 } });
    expect(parsed.success && parsed.data.surface).toEqual({ value: 3, unit: "ha" });
  });

  it("rejects an invalid exact filter value", () => {
    expect(buildCustomFieldFilter(bare, { eq: "abc" }).ok).toBe(false);
    expect(buildCustomFieldFilter(bare, { min: "abc" }).ok).toBe(false);
    expect(buildCustomFieldFilter(bare, { min: "1", max: "abc" }).ok).toBe(false);
  });
});

describe("unknown definition types never accept or format data", () => {
  it("rejects any value", () => {
    expect(buildValueSchema([unknownType]).safeParse({ weird: "x" }).success).toBe(false);
  });

  it("formats as empty", () => {
    expect(formatCustomValue(unknownType, "x", "en")).toBe("");
  });

  it("cannot be filtered", () => {
    expect(buildCustomFieldFilter(unknownType, { eq: "x" }).ok).toBe(false);
  });
});
