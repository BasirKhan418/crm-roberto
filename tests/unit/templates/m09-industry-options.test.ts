/**
 * M09/F6: workspace setup "Your business" step helpers (lib/templates/industry-options.ts).
 */
import { describe, expect, it } from "vitest";

import { INDUSTRY_ICON_NAMES, INDUSTRY_SKIP, industryIconName, industryKeyForSubmit, nextRadioIndex, parsePublicTemplates } from "@/lib/templates/industry-options";

describe("parsePublicTemplates", () => {
  it("keeps valid published rows in order, with localized fallbacks and known icons", () => {
    const options = parsePublicTemplates({
      success: true,
      items: [
        { key: "construction", name: { en: "Construction", fr: "Construction" }, description: { en: "Sites", fr: "Chantiers" }, icon: "HardHat" },
        { key: "retail", name: { en: "Retail" }, description: null, icon: "Rocket" },
        { key: "cleaning", name: { fr: "Nettoyage" }, description: { en: "Cleaning" }, icon: "Sparkles" },
      ],
    });
    expect(options).toEqual([
      { key: "construction", name: { en: "Construction", fr: "Construction" }, description: { en: "Sites", fr: "Chantiers" }, icon: "HardHat" },
      { key: "retail", name: { en: "Retail", fr: "Retail" }, description: { en: "", fr: "" }, icon: "Briefcase" },
      { key: "cleaning", name: { en: "Nettoyage", fr: "Nettoyage" }, description: { en: "Cleaning", fr: "Cleaning" }, icon: "Sparkles" },
    ]);
  });

  it("drops malformed rows, invalid / duplicate keys and nameless rows", () => {
    const options = parsePublicTemplates({
      items: [null, "x", { key: 1 }, { key: "Bad Key", name: { en: "X" } }, { key: "ok", name: { en: "Ok" } }, { key: "ok", name: { en: "Twice" } }, { key: "noname", name: { en: " " } }, { key: "noname2" }],
    });
    expect(options.map((option) => option.key)).toEqual(["ok"]);
  });

  it("returns [] for anything that is not a list payload", () => {
    expect(parsePublicTemplates(null)).toEqual([]);
    expect(parsePublicTemplates("x")).toEqual([]);
    expect(parsePublicTemplates({ items: "x" })).toEqual([]);
  });
});

describe("industryIconName / industryKeyForSubmit", () => {
  it("maps the seeded icons and falls back to Briefcase", () => {
    for (const name of INDUSTRY_ICON_NAMES) expect(industryIconName(name)).toBe(name);
    expect(industryIconName("Rocket")).toBe("Briefcase");
    expect(industryIconName(undefined)).toBe("Briefcase");
  });

  it("skip / nothing / invalid → null (no template); a key → the key", () => {
    expect(industryKeyForSubmit(null)).toBeNull();
    expect(industryKeyForSubmit(undefined)).toBeNull();
    expect(industryKeyForSubmit("")).toBeNull();
    expect(industryKeyForSubmit(INDUSTRY_SKIP)).toBeNull();
    expect(industryKeyForSubmit("Not valid")).toBeNull();
    expect(industryKeyForSubmit("construction")).toBe("construction");
  });
});

describe("nextRadioIndex (arrow keys, wrapping)", () => {
  it("moves forward / backward with wrap, Home / End", () => {
    expect(nextRadioIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextRadioIndex("ArrowDown", 2, 3)).toBe(0);
    expect(nextRadioIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(nextRadioIndex("ArrowUp", 2, 3)).toBe(1);
    expect(nextRadioIndex("Home", 2, 3)).toBe(0);
    expect(nextRadioIndex("End", 0, 3)).toBe(2);
  });

  it("other keys, empty groups and out-of-range starts", () => {
    expect(nextRadioIndex("Enter", 0, 3)).toBeNull();
    expect(nextRadioIndex(" ", 0, 3)).toBeNull();
    expect(nextRadioIndex("ArrowRight", 0, 0)).toBeNull();
    expect(nextRadioIndex("ArrowRight", -1, 3)).toBe(1);
    expect(nextRadioIndex("ArrowLeft", 9, 3)).toBe(2);
  });
});
