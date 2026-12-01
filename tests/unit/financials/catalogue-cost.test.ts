/** M03/B6.4 + M03-D66: catalogue cost price helpers (visibility, margin, write gate). */
import { describe, expect, it } from "vitest";

import { catalogueMarginPct, presentCatalogueItem, withoutHiddenCatalogueCost } from "@/lib/financials/catalogue";

describe("withoutHiddenCatalogueCost (M03-D66)", () => {
  it.each([
    ["a number", { name: "x", costPriceExcludingTax: 1 }],
    ["null (clearing is a write)", { name: "x", costPriceExcludingTax: null }],
    ["undefined", { name: "x", costPriceExcludingTax: undefined }],
  ])("drops the cost key (%s) when the caller cannot see it, and keeps the rest", (_label, input) => {
    const result = withoutHiddenCatalogueCost(input, false);
    expect(result).toEqual({ name: "x" });
    expect("costPriceExcludingTax" in result).toBe(false);
    expect(input).toHaveProperty("costPriceExcludingTax"); // the parsed input is not mutated
  });

  it("returns the input unchanged when the caller can see the cost, or when no cost was sent", () => {
    const withCost = { name: "x", costPriceExcludingTax: 5 };
    expect(withoutHiddenCatalogueCost(withCost, true)).toBe(withCost);
    const withoutCost = { name: "x" };
    expect(withoutHiddenCatalogueCost(withoutCost, false)).toBe(withoutCost);
  });
});

describe("catalogueMarginPct", () => {
  it.each([
    [1000, 600, 40],
    [1000, 1200, -20],
    [1000, 0, 100],
    [3, 1, 66.67],
  ])("price %d, cost %d → %d %%", (price, cost, expected) => {
    expect(catalogueMarginPct(price, cost)).toBe(expected);
  });

  it.each([
    [0, 10],
    [-5, 1],
    [1000, null],
    [null, 10],
    ["1000", 10],
    [Number.NaN, 10],
    [1000, Number.POSITIVE_INFINITY],
  ])("price %s, cost %s → null", (price, cost) => {
    expect(catalogueMarginPct(price, cost)).toBeNull();
  });
});

describe("presentCatalogueItem", () => {
  it("adds marginPct and keeps the cost for callers who can see it", () => {
    expect(presentCatalogueItem({ name: "x", priceExcludingTax: 1000, costPriceExcludingTax: 600 }, true)).toEqual({
      name: "x",
      priceExcludingTax: 1000,
      costPriceExcludingTax: 600,
      marginPct: 40,
    });
    expect(presentCatalogueItem({ name: "y", priceExcludingTax: 1000 }, true)).toMatchObject({ costPriceExcludingTax: null, marginPct: null });
  });

  it("strips the cost and the margin for everyone else; non-objects pass through", () => {
    const stripped = presentCatalogueItem({ name: "x", priceExcludingTax: 1000, costPriceExcludingTax: 600 }, false) as Record<string, unknown>;
    expect(stripped).toEqual({ name: "x", priceExcludingTax: 1000 });
    expect(presentCatalogueItem(null, false)).toBeNull();
    expect(presentCatalogueItem("x", true)).toBe("x");
  });
});
