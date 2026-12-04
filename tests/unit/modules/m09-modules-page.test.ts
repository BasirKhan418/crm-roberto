/**
 * M09/F2 (Wave 2 agent C): pure helpers of the company Modules page (lib/modules/modules-page.ts), every branch.
 */
import { describe, expect, it } from "vitest";

import {
  canToggleVisibility,
  formatGb,
  formatLicenceDate,
  formatModulePrice,
  groupActiveModules,
  licenceStatusTone,
  moduleSource,
  nextHiddenModuleKeys,
  usageBar,
  type ModuleRowLike,
} from "@/lib/modules/modules-page";

const row = (patch: Partial<ModuleRowLike>): ModuleRowLike => ({
  key: "x",
  category: "addon",
  entitled: true,
  hidden: false,
  reason: "plan",
  includedInPlan: false,
  isAddon: false,
  ...patch,
});

describe("moduleSource", () => {
  it("core first, then override, add-on, plan, legacy, other", () => {
    expect(moduleSource(row({ category: "core", reason: "override" }))).toBe("core");
    expect(moduleSource(row({ reason: "override", isAddon: true, includedInPlan: true }))).toBe("override");
    expect(moduleSource(row({ reason: "plan", isAddon: true }))).toBe("addon");
    expect(moduleSource(row({ reason: "addon" }))).toBe("addon");
    expect(moduleSource(row({ reason: "dependency", includedInPlan: true }))).toBe("plan");
    expect(moduleSource(row({ reason: "plan" }))).toBe("plan");
    expect(moduleSource(row({ reason: "legacy" }))).toBe("legacy");
    expect(moduleSource(row({ reason: "dependency" }))).toBe("other");
  });
});

describe("canToggleVisibility", () => {
  it("only entitled non-core modules", () => {
    expect(canToggleVisibility(row({ category: "core" }))).toBe(false);
    expect(canToggleVisibility(row({ entitled: false }))).toBe(false);
    expect(canToggleVisibility(row({ category: "premium" }))).toBe(true);
  });
});

describe("groupActiveModules", () => {
  it("keeps entitled rows by category order and drops empty groups", () => {
    const rows = [
      row({ key: "p", category: "premium" }),
      row({ key: "c", category: "core" }),
      row({ key: "a1", category: "addon" }),
      row({ key: "off", category: "addon", entitled: false }),
      row({ key: "a2", category: "addon" }),
    ];
    expect(groupActiveModules(rows).map((group) => [group.category, group.modules.map((item) => item.key)])).toEqual([
      ["core", ["c"]],
      ["addon", ["a1", "a2"]],
      ["premium", ["p"]],
    ]);
    expect(groupActiveModules([row({ category: "premium", entitled: false })])).toEqual([]);
  });
});

describe("nextHiddenModuleKeys", () => {
  it("adds once, removes, keeps the order", () => {
    expect(nextHiddenModuleKeys(["a", "b"], "c", true)).toEqual(["a", "b", "c"]);
    expect(nextHiddenModuleKeys(["a", "b"], "a", true)).toEqual(["b", "a"]);
    expect(nextHiddenModuleKeys(["a", "b"], "a", false)).toEqual(["b"]);
    expect(nextHiddenModuleKeys([], "a", false)).toEqual([]);
  });
});

describe("usageBar", () => {
  it("unlimited when the limit is null / undefined", () => {
    expect(usageBar(5, null)).toEqual({ percent: null, danger: false, unlimited: true });
    expect(usageBar(5, undefined)).toEqual({ percent: null, danger: false, unlimited: true });
  });
  it("percent rounded to 0.1, red from 90 %, clamped at 100", () => {
    expect(usageBar(1, 3)).toEqual({ percent: 33.3, danger: false, unlimited: false });
    expect(usageBar(9, 10)).toEqual({ percent: 90, danger: true, unlimited: false });
    expect(usageBar(15, 10)).toEqual({ percent: 100, danger: true, unlimited: false });
  });
  it("zero / negative / NaN usage counts as 0; a zero limit is full only when something is used", () => {
    expect(usageBar(-1, 10).percent).toBe(0);
    expect(usageBar(Number.NaN, 10).percent).toBe(0);
    expect(usageBar(0, 0)).toEqual({ percent: 0, danger: false, unlimited: false });
    expect(usageBar(2, 0)).toEqual({ percent: 100, danger: true, unlimited: false });
  });
});

describe("formatModulePrice", () => {
  it("null for missing, non-finite or non-positive prices", () => {
    expect(formatModulePrice(null, "en")).toBeNull();
    expect(formatModulePrice(undefined, "en")).toBeNull();
    expect(formatModulePrice(Number.NaN, "en")).toBeNull();
    expect(formatModulePrice(0, "en")).toBeNull();
  });
  it("whole euros without decimals, else 2; FR uses a comma and a trailing €", () => {
    expect(formatModulePrice(1200, "en")).toBe("€12");
    expect(formatModulePrice(1250, "en")).toBe("€12.50");
    expect(formatModulePrice(1250, "fr")).toMatch(/^12,50\s€$/);
    expect(formatModulePrice(1200, "en", "")).toBe("€12");
  });
});

describe("formatGb", () => {
  it("max 2 decimals, locale separator, 0 for invalid", () => {
    expect(formatGb(1.256, "en")).toBe("1.26");
    expect(formatGb(1.5, "fr")).toBe("1,5");
    expect(formatGb(null, "en")).toBe("0");
    expect(formatGb(Number.POSITIVE_INFINITY, "en")).toBe("0");
  });
});

describe("formatLicenceDate", () => {
  it("formats in Luxembourg time; null for empty / invalid", () => {
    expect(formatLicenceDate("2026-12-31T23:30:00.000Z", "en")).toBe("1 Jan 2027");
    expect(formatLicenceDate("2026-12-12T10:00:00.000Z", "fr")).toMatch(/^12 déc\.? 2026$/);
    expect(formatLicenceDate(null, "en")).toBeNull();
    expect(formatLicenceDate("not a date", "en")).toBeNull();
  });
});

describe("licenceStatusTone", () => {
  it("maps every status", () => {
    expect(licenceStatusTone("active")).toBe("success");
    expect(licenceStatusTone("trialing")).toBe("info");
    expect(licenceStatusTone("past_due")).toBe("warning");
    expect(licenceStatusTone("grace")).toBe("warning");
    expect(licenceStatusTone("cancelled")).toBe("danger");
    expect(licenceStatusTone("suspended")).toBe("danger");
    expect(licenceStatusTone(null)).toBe("neutral");
  });
});
