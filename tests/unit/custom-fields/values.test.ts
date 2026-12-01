import { describe, expect, it } from "vitest";

import type { CustomFieldDefinitionLike } from "@/lib/custom-fields/constants";
import { allowedUnitsOf, buildValueSchema, formatCustomValue, isIsoDate, optionLabel } from "@/lib/custom-fields/values";

const def = (overrides: Partial<CustomFieldDefinitionLike> & Pick<CustomFieldDefinitionLike, "key" | "type">): CustomFieldDefinitionLike => ({
  entity: "client",
  label: { en: overrides.key, fr: overrides.key },
  ...overrides,
});

const text = def({ key: "site_code", type: "text" });
const num = def({ key: "budget", type: "number", decimals: 2 });
const qty = def({ key: "qty", type: "number", decimals: 3 });
const whole = def({ key: "count", type: "number", decimals: 0 });
const date = def({ key: "start", type: "date" });
const bool = def({ key: "vip", type: "boolean" });
const list = def({
  key: "segment",
  type: "list",
  options: [
    { value: "private", label: { en: "Private", fr: "Particulier" } },
    { value: "pro", label: { en: "Professional", fr: "Professionnel" } },
    { value: "old", label: { en: "Old", fr: "Ancien" }, archived: true },
  ],
});
const multi = def({ ...list, key: "tags", multiple: true });
const surface = def({ key: "surface", type: "amount_unit", unit: "m²", allowedUnits: ["m2", "ha"], decimals: 2 });

function parse(defs: CustomFieldDefinitionLike[], input: unknown, existing = {}) {
  return buildValueSchema(defs, existing).safeParse(input);
}

describe("buildValueSchema: valid values per type", () => {
  it.each([
    ["text", text, { site_code: "  LU-001 " }, { site_code: "LU-001" }],
    ["text accents", text, { site_code: "Château d'Échternach" }, { site_code: "Château d'Échternach" }],
    ["text empty → null", text, { site_code: "" }, { site_code: null }],
    ["number", num, { budget: 1234.5 }, { budget: 1234.5 }],
    ["number 0", num, { budget: 0 }, { budget: 0 }],
    ["number negative", num, { budget: -12.345 }, { budget: -12.35 }],
    ["number rounding 0.005", num, { budget: 1.005 }, { budget: 1.01 }],
    ["number 3 decimals", qty, { qty: 12.3456 }, { qty: 12.346 }],
    ["number 0 decimals", whole, { count: 2.5 }, { count: 3 }],
    ["number very large", num, { budget: 1e12 }, { budget: 1e12 }],
    ["date", date, { start: "2026-12-01" }, { start: "2026-12-01" }],
    ["boolean true", bool, { vip: true }, { vip: true }],
    ["boolean false", bool, { vip: false }, { vip: false }],
    ["list", list, { segment: "pro" }, { segment: "pro" }],
    ["list multiple", multi, { tags: ["pro", "private"] }, { tags: ["pro", "private"] }],
    ["amount default unit", surface, { surface: { value: 12.5 } }, { surface: { value: 12.5, unit: "m²" } }],
    ["amount allowed unit", surface, { surface: { value: 1.234, unit: "ha" } }, { surface: { value: 1.23, unit: "ha" } }],
    ["null optional", num, { budget: null }, { budget: null }],
    ["missing optional", num, {}, {}],
  ])("%s", (_label, definition, input, expected) => {
    const result = parse([definition], input);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(expected);
  });
});

describe("buildValueSchema: invalid values per type", () => {
  it.each([
    ["text too long", text, { site_code: "x".repeat(2001) }],
    ["text number", text, { site_code: 12 }],
    ["number string", num, { budget: "12" }],
    ["number NaN", num, { budget: Number.NaN }],
    ["number infinity", num, { budget: Number.POSITIVE_INFINITY }],
    ["date format", date, { start: "01/12/2026" }],
    ["date impossible", date, { start: "2026-02-30" }],
    ["boolean string", bool, { vip: "yes" }],
    ["list unknown", list, { segment: "vip" }],
    ["list archived option (new value)", list, { segment: "old" }],
    ["list multiple not array", multi, { tags: "pro" }],
    ["list multiple duplicate", multi, { tags: ["pro", "pro"] }],
    ["amount unit not allowed", surface, { surface: { value: 3, unit: "kg" } }],
    ["amount missing value", surface, { surface: { unit: "m²" } }],
    ["amount plain number", surface, { surface: 12 }],
    ["operator object", text, { site_code: { $gt: "" } }],
  ])("%s", (_label, definition, input) => {
    const result = parse([definition], input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path[0]).toBe(definition.key);
  });
});

describe("buildValueSchema: required, archived, unknown keys", () => {
  it.each([
    ["missing", {}],
    ["null", { site_code: null }],
    ["empty text", { site_code: "" }],
  ])("required text rejects %s", (_label, input) => {
    const result = parse([{ ...text, required: true }], input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe("customFields.required");
  });

  it("required boolean accepts false", () => {
    expect(parse([{ ...bool, required: true }], { vip: false }).success).toBe(true);
  });

  it("required multiple list rejects an empty array", () => {
    expect(parse([{ ...multi, required: true }], { tags: [] }).success).toBe(false);
  });

  it("keeps an archived option the record already has", () => {
    expect(parse([list], { segment: "old" }, { segment: "old" }).success).toBe(true);
    expect(parse([multi], { tags: ["old", "pro"] }, { tags: ["old"] }).success).toBe(true);
  });

  it("strips unknown keys (never stored)", () => {
    const result = parse([text], { site_code: "A", hacker: "x", $where: "1" });
    expect(result.data).toEqual({ site_code: "A" });
  });

  it("ignores archived definitions (their keys are stripped from input)", () => {
    const result = parse([{ ...text, archivedAt: new Date() }], { site_code: "A" });
    expect(result.data).toEqual({});
  });
});

describe("formatCustomValue", () => {
  it.each([
    ["text", text, "LU-001", "en", "LU-001"],
    ["number en", num, 1234.5, "en", "1,234.5"],
    ["number fr", num, 1234.5, "fr", "1 234,5"],
    ["date en", date, "2026-12-01", "en", "1 Dec 2026"],
    ["date fr", date, "2026-12-01", "fr", "01/12/2026"],
    ["boolean en yes", bool, true, "en", "Yes"],
    ["boolean en no", bool, false, "en", "No"],
    ["boolean fr", bool, true, "fr", "Oui"],
    ["boolean fr no", bool, false, "fr", "Non"],
    ["list fr", list, "private", "fr", "Particulier"],
    ["list archived label", list, "old", "en", "Old"],
    ["list unknown value", list, "gone", "en", "gone"],
    ["list multiple", multi, ["pro", "private"], "fr", "Professionnel, Particulier"],
    ["amount fr", surface, { value: 12.5, unit: "m²" }, "fr", "12,5 m²"],
    ["amount en", surface, { value: 12.5, unit: "m²" }, "en", "12.5 m²"],
    ["null", text, null, "en", ""],
    ["empty", text, "", "en", ""],
    ["malformed number", num, "abc", "en", ""],
    ["malformed date", date, "nope", "fr", ""],
    ["malformed boolean", bool, "yes", "fr", ""],
    ["malformed amount", surface, "12", "fr", ""],
    ["amount NaN", surface, { value: "x" }, "fr", ""],
  ] as const)("%s", (_label, definition, value, locale, expected) => {
    expect(formatCustomValue(definition, value, locale)).toBe(expected);
  });

  it("amount without unit shows the bare number", () => {
    expect(formatCustomValue(def({ key: "n", type: "amount_unit" }), { value: 2 }, "en")).toBe("2");
  });
});

describe("helpers", () => {
  it("isIsoDate", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2025-02-29")).toBe(false);
    expect(isIsoDate("2026-1-1")).toBe(false);
  });

  it("allowedUnitsOf puts the default unit first once", () => {
    expect(allowedUnitsOf(surface)).toEqual(["m²", "m2", "ha"]);
    expect(allowedUnitsOf(def({ key: "u", type: "amount_unit", unit: "h", allowedUnits: ["h"] }))).toEqual(["h"]);
  });

  it("optionLabel falls back to EN then the value", () => {
    const d = def({ key: "x", type: "list", options: [{ value: "a", label: { en: "A", fr: "" } }, { value: "b" }] });
    expect(optionLabel(d, "a", "fr")).toBe("A");
    expect(optionLabel(d, "b", "fr")).toBe("b");
  });
});
