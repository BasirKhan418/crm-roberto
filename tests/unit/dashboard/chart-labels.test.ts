import { describe, expect, it } from "vitest";

import { comparisonLabel, fallbackLabel, isAllZero, itemCount, monthLabel } from "@/lib/dashboard/chart-labels";

describe("dashboard chart labels (report v3 I1)", () => {
  it("translates the comparison rows and the API fallbacks", () => {
    expect(comparisonLabel("fr", "gross_profit", "Gross profit")).toBe("Marge brute");
    expect(comparisonLabel("fr", "vat_balance", "VAT balance")).toBe("Solde TVA");
    expect(comparisonLabel("en", "revenue", "x")).toBe("Revenue");
    expect(comparisonLabel("fr", "other", "Other")).toBe("Other");
    expect(fallbackLabel("fr", "Uncategorized")).toBe("Sans catégorie");
    expect(fallbackLabel("fr", "Béton")).toBe("Béton");
  });

  it("names months in the user's language", () => {
    expect(monthLabel("fr", "2026-02", "Feb")).toMatch(/^févr\.? 26$/);
    expect(monthLabel("en", "2026-04", "x")).toBe("Apr 26");
    expect(monthLabel("fr", "current", "Actuelle")).toBe("Actuelle");
  });

  it("counts items without « (s) »", () => {
    expect(itemCount("fr", 0)).toBe("0 élément");
    expect(itemCount("fr", 1)).toBe("1 élément");
    expect(itemCount("fr", 3)).toBe("3 éléments");
    expect(itemCount("en", 1)).toBe("1 item");
    expect(itemCount("en", 0)).toBe("0 items");
  });

  it("spots a series with nothing to draw", () => {
    expect(isAllZero([{ a: 0, b: 0 }, { a: 0, b: 0 }], (row) => [row.a, row.b])).toBe(true);
    expect(isAllZero([{ a: 0, b: 5 }], (row) => [row.a, row.b])).toBe(false);
    expect(isAllZero([], () => [1])).toBe(true);
  });
});
