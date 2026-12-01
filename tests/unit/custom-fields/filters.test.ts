import { describe, expect, it } from "vitest";

import type { CustomFieldDefinitionLike } from "@/lib/custom-fields/constants";
import { buildCustomFieldFilter, escapeRegex } from "@/lib/custom-fields/values";

const def = (overrides: Partial<CustomFieldDefinitionLike> & Pick<CustomFieldDefinitionLike, "key" | "type">): CustomFieldDefinitionLike => ({
  entity: "client",
  label: { en: overrides.key, fr: overrides.key },
  filterable: true,
  ...overrides,
});

const text = def({ key: "site_code", type: "text" });
const num = def({ key: "budget", type: "number" });
const date = def({ key: "start", type: "date" });
const bool = def({ key: "vip", type: "boolean" });
const list = def({ key: "segment", type: "list", options: [{ value: "private" }, { value: "pro" }] });
const surface = def({ key: "surface", type: "amount_unit", unit: "m²" });

describe("buildCustomFieldFilter", () => {
  it("text → case-insensitive, escaped regex (a.*b is literal)", () => {
    const result = buildCustomFieldFilter(text, { eq: "a.*b" });
    expect(result).toEqual({ ok: true, condition: { "customFields.site_code": { $regex: "a\\.\\*b", $options: "i" } } });
    const regex = new RegExp((result as { condition: Record<string, { $regex: string }> }).condition["customFields.site_code"].$regex, "i");
    expect(regex.test("A.*B")).toBe(true);
    expect(regex.test("axxb")).toBe(false);
  });

  it("text longer than 100 chars is rejected", () => {
    expect(buildCustomFieldFilter(text, { eq: "x".repeat(101) }).ok).toBe(false);
  });

  it("number equality and ranges", () => {
    expect(buildCustomFieldFilter(num, { eq: "10" })).toEqual({ ok: true, condition: { "customFields.budget": { $eq: 10 } } });
    expect(buildCustomFieldFilter(num, { min: "5", max: "10.5" })).toEqual({ ok: true, condition: { "customFields.budget": { $gte: 5, $lte: 10.5 } } });
    expect(buildCustomFieldFilter(num, { min: "-3" })).toEqual({ ok: true, condition: { "customFields.budget": { $gte: -3 } } });
  });

  it("amount_unit ranges target .value", () => {
    expect(buildCustomFieldFilter(surface, { min: "100" })).toEqual({ ok: true, condition: { "customFields.surface.value": { $gte: 100 } } });
  });

  it("date ranges", () => {
    expect(buildCustomFieldFilter(date, { min: "2026-01-01", max: "2026-12-31" })).toEqual({
      ok: true,
      condition: { "customFields.start": { $gte: "2026-01-01", $lte: "2026-12-31" } },
    });
    expect(buildCustomFieldFilter(date, { min: "2026-13-01" }).ok).toBe(false);
  });

  it("list → $in of known options only", () => {
    expect(buildCustomFieldFilter(list, { eq: "pro,private" })).toEqual({ ok: true, condition: { "customFields.segment": { $in: ["pro", "private"] } } });
    expect(buildCustomFieldFilter(list, { eq: "vip" }).ok).toBe(false);
  });

  it("boolean equality", () => {
    expect(buildCustomFieldFilter(bool, { eq: "true" })).toEqual({ ok: true, condition: { "customFields.vip": true } });
    expect(buildCustomFieldFilter(bool, { eq: "false" })).toEqual({ ok: true, condition: { "customFields.vip": false } });
    expect(buildCustomFieldFilter(bool, { eq: "1" }).ok).toBe(false);
  });

  it.each([
    ["object on text", text, { eq: { $gt: "" } }],
    ["object on number", num, { min: { $gt: "" } }],
    ["object on list", list, { eq: { $ne: null } }],
    ["$where string on number", num, { eq: "$where" }],
    ["JSON operator string on list", list, { eq: '{"$gt":""}' }],
    ["array on boolean", bool, { eq: ["true"] }],
    ["range on text", text, { min: "a" }],
    ["range on list", list, { max: "pro" }],
    ["range on boolean", bool, { min: "true" }],
    ["number with exponent", num, { eq: "1e3" }],
    ["empty number", num, {}],
    ["empty text", text, { eq: "   " }],
  ])("rejects %s", (_label, definition, input) => {
    expect(buildCustomFieldFilter(definition, input as never)).toEqual({ ok: false, message: "customFields.invalidFilter" });
  });

  it("escapeRegex escapes every metacharacter", () => {
    expect(escapeRegex("^$.*+?()[]{}|\\")).toBe("\\^\\$\\.\\*\\+\\?\\(\\)\\[\\]\\{\\}\\|\\\\");
  });
});
