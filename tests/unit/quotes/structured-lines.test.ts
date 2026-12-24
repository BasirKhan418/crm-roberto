/**
 * M04/B1: structured quote lines (sections, notes, subtotals, decimal quantities) in lib/quote-calculations.ts.
 * Legacy lines (no kind) must compute exactly as before: compared with tests/fixtures/quotes/legacy-totals.json,
 * frozen with the pre-M04 function.
 */
import { describe, expect, it } from "vitest";

import legacy from "@/tests/fixtures/quotes/legacy-totals.json";
import {
  buildStructuredRenderRows,
  computeQuoteLine,
  computeQuoteTotals,
  computeSectionSubtotals,
  formatLineQuantity,
  isMoneyLine,
  isStructuredLineList,
  normalizeQuoteLineKind,
  type QuoteLineComputationInput,
} from "@/lib/quote-calculations";

describe("legacy lines (no kind)", () => {
  it.each(legacy.quotes.map((quote) => [quote.name, quote] as const))("%s: identical lines and totals to the frozen fixture", (_name, quote) => {
    const lines = quote.lineItems as QuoteLineComputationInput[];
    const computed = lines.map((line) => computeQuoteLine(line));
    const amounts = (rows: ReadonlyArray<object>) => rows.map((row) => ({ ...row, discountPercentage: undefined }));
    expect(amounts(computed)).toEqual(amounts(quote.computedLines));
    // Client report 24 Dec 2026 P1-01: the typed percentage is kept (12,5 %) instead of one derived from the rounded price.
    computed.forEach((line, index) => expect(line.discountPercentage).toBeCloseTo(quote.computedLines[index].discountPercentage, 2));
    // Client report 17 Dec 2026 B3/B4: the totals gained the overall-discount fields; at 0 % the frozen ones are
    // unchanged and the new ones are neutral.
    const totals = computeQuoteTotals(lines);
    expect(totals).toMatchObject(quote.totals);
    expect(totals).toMatchObject({ globalDiscountPercent: 0, globalDiscountExcludingTax: 0, linesExcludingTax: totals.totalExcludingTax });
  });

  it("still treats non-finite and non-positive quantities as 1 (validators refuse them earlier)", () => {
    expect(computeQuoteLine({ quantity: Number.NaN, unitPriceExcludingTax: 100, vatRate: 0 }).quantity).toBe(1);
    expect(computeQuoteLine({ quantity: 0, unitPriceExcludingTax: 100, vatRate: 0 }).quantity).toBe(1);
    expect(computeQuoteLine({ quantity: -2, unitPriceExcludingTax: 100, vatRate: 0 }).quantity).toBe(1);
    expect(computeQuoteLine({ quantity: 0.0004, unitPriceExcludingTax: 100, vatRate: 0 }).quantity).toBe(1);
  });
});

describe("kinds", () => {
  it.each([
    [undefined, "item"],
    [null, "item"],
    ["item", "item"],
    ["section", "section"],
    ["note", "note"],
    ["subtotal", "subtotal"],
    ["unknown", "item"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeQuoteLineKind(input)).toBe(expected);
    expect(isMoneyLine(input)).toBe(expected === "item");
  });

  it.each(["section", "note", "subtotal"])("a %s line computes to zero amounts even with a price", (kind) => {
    expect(computeQuoteLine({ kind, quantity: 4, unitPriceExcludingTax: 5000, baseUnitPriceExcludingTax: 6000, discountPercentage: 10, vatRate: 17 })).toEqual({
      quantity: 0,
      unitPriceExcludingTax: 0,
      baseUnitPriceExcludingTax: 0,
      discountPercentage: 0,
      totalExcludingTaxBeforeDiscount: 0,
      discountAmountExcludingTax: 0,
      totalExcludingTax: 0,
      vatRate: 0,
      vatAmount: 0,
      totalIncludingTax: 0,
    });
  });

  it("sections and notes add nothing to the totals", () => {
    const items: QuoteLineComputationInput[] = [{ kind: "item", quantity: 2, unitPriceExcludingTax: 1000, vatRate: 17 }];
    const withStructure: QuoteLineComputationInput[] = [
      { kind: "section", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
      ...items,
      { kind: "note", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
      { kind: "subtotal", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
    ];
    expect(computeQuoteTotals(withStructure)).toEqual(computeQuoteTotals(items));
  });
});

describe("decimal quantities", () => {
  it("12.5 × 18.40 = 230.00", () => {
    const line = computeQuoteLine({ kind: "item", quantity: 12.5, unitPriceExcludingTax: 1840, vatRate: 17 });
    expect(line.quantity).toBe(12.5);
    expect(line.totalExcludingTax).toBe(23000);
    expect(line.vatAmount).toBe(3910);
    expect(line.totalIncludingTax).toBe(26910);
  });

  it("0.333 × 3.00 rounds once per line to the cent (0.999 → 1.00)", () => {
    const line = computeQuoteLine({ quantity: 0.333, unitPriceExcludingTax: 300, vatRate: 0 });
    expect(line.quantity).toBe(0.333);
    expect(line.totalExcludingTax).toBe(100);
  });

  it("rounds the quantity to 3 decimals BEFORE multiplying (1.2345 → 1.235)", () => {
    const line = computeQuoteLine({ quantity: 1.2345, unitPriceExcludingTax: 1000, vatRate: 0 });
    expect(line.quantity).toBe(1.235);
    expect(line.totalExcludingTax).toBe(1235);
  });

  it("rounds a half cent away from zero (2.5 × 0.01 = 0.025 → 0.03)", () => {
    expect(computeQuoteLine({ quantity: 2.5, unitPriceExcludingTax: 1, vatRate: 0 }).totalExcludingTax).toBe(3);
  });

  it("keeps the before-discount total in whole cents with a discount", () => {
    const line = computeQuoteLine({ quantity: 1.5, unitPriceExcludingTax: 999, baseUnitPriceExcludingTax: 1111, vatRate: 17 });
    expect(line.totalExcludingTaxBeforeDiscount).toBe(1667);
    expect(line.totalExcludingTax).toBe(1499);
    expect(line.discountAmountExcludingTax).toBe(168);
  });

  it("sums per-line rounded amounts", () => {
    const totals = computeQuoteTotals([
      { quantity: 0.333, unitPriceExcludingTax: 300, vatRate: 0 },
      { quantity: 0.333, unitPriceExcludingTax: 300, vatRate: 0 },
      { quantity: 0.333, unitPriceExcludingTax: 300, vatRate: 0 },
    ]);
    expect(totals.totalExcludingTax).toBe(300);
  });
});

const nested = [
  { kind: "section", number: "1", level: 0, totalExcludingTax: 0 },
  { kind: "section", number: "1.1", level: 1, totalExcludingTax: 0 },
  { kind: "item", number: "1.1.1", level: 2, totalExcludingTax: 1000 },
  { kind: "item", number: "1.1.2", level: 2, totalExcludingTax: 2000 },
  { kind: "section", number: "1.2", level: 1, totalExcludingTax: 0 },
  { kind: "section", number: "1.2.1", level: 2, totalExcludingTax: 0 },
  { kind: "item", number: "1.2.1.1", level: 3, totalExcludingTax: 400 },
  { kind: "note", number: null, level: 3, totalExcludingTax: 0 },
  { kind: "section", number: "2", level: 0, totalExcludingTax: 0 },
  { kind: "item", number: "2.1", level: 1, totalExcludingTax: 50 },
];

describe("computeSectionSubtotals", () => {
  it("sums the items under each section, nested sections included (1 / 1.1 / 1.1.1)", () => {
    const subtotals = computeSectionSubtotals(nested);
    expect([...subtotals.entries()]).toEqual([
      [0, 3400],
      [1, 3000],
      [4, 400],
      [5, 400],
      [8, 50],
    ]);
  });

  it("returns an empty map for legacy lines and an empty list", () => {
    expect(computeSectionSubtotals([{ totalExcludingTax: 100 }, { totalExcludingTax: 200 }]).size).toBe(0);
    expect(computeSectionSubtotals([]).size).toBe(0);
  });

  it("counts an empty section as 0 and ignores items before the first section", () => {
    const subtotals = computeSectionSubtotals([
      { kind: "item", totalExcludingTax: 999 },
      { kind: "section", level: 0, totalExcludingTax: 0 },
      { kind: "section", level: 0, totalExcludingTax: 0 },
      { kind: "item", level: 1, totalExcludingTax: 5 },
    ]);
    expect([...subtotals.entries()]).toEqual([
      [1, 0],
      [2, 5],
    ]);
  });

  it("clamps invalid levels and ignores non-finite amounts", () => {
    const subtotals = computeSectionSubtotals([
      { kind: "section", level: -3, totalExcludingTax: 0 },
      { kind: "section", level: 99, totalExcludingTax: 0 },
      { kind: "item", level: Number.NaN, totalExcludingTax: Number.NaN },
      { kind: "item", totalExcludingTax: 7 },
    ]);
    expect([...subtotals.entries()]).toEqual([
      [0, 7],
      [1, 7],
    ]);
  });
});

describe("buildStructuredRenderRows", () => {
  it("prints every line in order and a subtotal after the last row of each section, innermost first", () => {
    const rows = buildStructuredRenderRows(nested);
    expect(rows.map((row) => (row.type === "line" ? row.index : `${row.type}:${"sectionIndex" in row ? row.sectionIndex : ""}:${row.amount}`))).toEqual([
      0,
      1,
      2,
      3,
      "autoSubtotal:1:3000",
      4,
      5,
      6,
      7,
      "autoSubtotal:5:400",
      "autoSubtotal:4:400",
      "autoSubtotal:0:3400",
      8,
      9,
      "autoSubtotal:8:50",
    ]);
    const first = rows.find((row) => row.type === "autoSubtotal");
    expect(first).toMatchObject({ number: "1.1" });
  });

  it("uses a stored subtotal row instead of the automatic one for its section", () => {
    const rows = buildStructuredRenderRows([
      { kind: "section", number: "A", level: 0, totalExcludingTax: 0 },
      { kind: "item", level: 1, totalExcludingTax: 120 },
      { kind: "subtotal", level: 1, totalExcludingTax: 0 },
      { kind: "section", number: "B", level: 0, totalExcludingTax: 0 },
      { kind: "item", level: 1, totalExcludingTax: 30 },
    ]);
    expect(rows).toEqual([
      { type: "line", index: 0 },
      { type: "line", index: 1 },
      { type: "storedSubtotal", index: 2, sectionIndex: 0, amount: 120 },
      { type: "line", index: 3 },
      { type: "line", index: 4 },
      { type: "autoSubtotal", sectionIndex: 3, number: "B", amount: 30 },
    ]);
  });

  it("gives a stored subtotal outside any section an amount of 0 and no number to unnumbered sections", () => {
    expect(
      buildStructuredRenderRows([{ kind: "subtotal", totalExcludingTax: 0 }, { kind: "section", number: " ", totalExcludingTax: 0 }, { kind: "item", level: 1, totalExcludingTax: 0 }])
    ).toEqual([
      { type: "storedSubtotal", index: 0, sectionIndex: null, amount: 0 },
      { type: "line", index: 1 },
      { type: "line", index: 2 },
      { type: "autoSubtotal", sectionIndex: 1, number: null, amount: 0 },
    ]);
  });

  it("v3 I16: no subtotal for a section without articles; 'Sous-total section 1' without the trailing dot", () => {
    expect(
      buildStructuredRenderRows([
        { kind: "section", number: "1.", level: 0, totalExcludingTax: 0 },
        { kind: "item", level: 1, totalExcludingTax: 500 },
        { kind: "section", number: "2.", level: 0, totalExcludingTax: 0 },
        { kind: "note", level: 1, totalExcludingTax: 0 },
      ])
    ).toEqual([
      { type: "line", index: 0 },
      { type: "line", index: 1 },
      { type: "autoSubtotal", sectionIndex: 0, number: "1", amount: 500 },
      { type: "line", index: 2 },
      { type: "line", index: 3 },
    ]);
  });

  it("client report 16 Dec 2026: articles before the first section get a plain subtotal before that section", () => {
    expect(
      buildStructuredRenderRows([
        { kind: "item", totalExcludingTax: 1000 },
        { kind: "note", totalExcludingTax: 0 },
        { kind: "item", totalExcludingTax: 250 },
        { kind: "section", number: "1", level: 0, totalExcludingTax: 0 },
        { kind: "item", level: 1, totalExcludingTax: 500 },
      ])
    ).toEqual([
      { type: "line", index: 0 },
      { type: "line", index: 1 },
      { type: "line", index: 2 },
      { type: "autoSubtotal", sectionIndex: null, number: null, amount: 1250 },
      { type: "line", index: 3 },
      { type: "line", index: 4 },
      { type: "autoSubtotal", sectionIndex: 3, number: "1", amount: 500 },
    ]);
    // Without any section there is no group to close: no subtotal row.
    expect(buildStructuredRenderRows([{ kind: "item", number: "1", totalExcludingTax: 1000 }]).filter((row) => row.type !== "line")).toEqual([]);
  });
});

describe("line maths edge cases (M04/T1: 100 % reachable branches)", () => {
  it.each([
    [-5, 0],
    [150, 100],
    [Number.NaN, 0],
    ["17", 0],
  ])("clamps VAT %j to %d %%", (vatRate, expected) => {
    const line = computeQuoteLine({ quantity: 1, unitPriceExcludingTax: 1000, vatRate: vatRate as number });
    expect(line.vatRate).toBe(expected);
    expect(line.vatAmount).toBe(Math.round(1000 * (expected / 100)));
  });

  it("a 100 % discount without a stored base keeps the unit price as the base (no division by zero)", () => {
    const line = computeQuoteLine({ quantity: 2, unitPriceExcludingTax: 500, discountPercentage: 100, vatRate: 0 });
    expect(line).toMatchObject({ baseUnitPriceExcludingTax: 500, discountPercentage: 0, totalExcludingTax: 1000, discountAmountExcludingTax: 0 });
  });

  it("a discount above 100 % is clamped to 100 % (same result as 100 %)", () => {
    const over = computeQuoteLine({ quantity: 1, unitPriceExcludingTax: 500, discountPercentage: 150, vatRate: 0 });
    const full = computeQuoteLine({ quantity: 1, unitPriceExcludingTax: 500, discountPercentage: 100, vatRate: 0 });
    expect(over).toEqual(full);
  });

  it("lifts a stored base below the unit price to the unit price", () => {
    const line = computeQuoteLine({ quantity: 3, unitPriceExcludingTax: 1200, baseUnitPriceExcludingTax: 1000, vatRate: 17 });
    expect(line).toMatchObject({ baseUnitPriceExcludingTax: 1200, discountPercentage: 0, totalExcludingTaxBeforeDiscount: 3600, totalExcludingTax: 3600 });
  });

  it("an item with a non-finite stored total adds 0 to its section subtotal", () => {
    const subtotals = computeSectionSubtotals([
      { kind: "section", number: "1", level: 0, totalExcludingTax: 0 },
      { kind: "item", level: 1, totalExcludingTax: Number.NaN },
      { kind: "item", level: 1, totalExcludingTax: 250 },
    ]);
    expect(subtotals.get(0)).toBe(250);
  });
});

describe("isStructuredLineList and formatLineQuantity", () => {
  it("detects structure only when a line has a non-item kind, a number or a unit", () => {
    expect(isStructuredLineList([{ totalExcludingTax: 1 }, { kind: "item" }])).toBe(false);
    expect(isStructuredLineList([{ number: "  " }, { unit: "" }])).toBe(false);
    expect(isStructuredLineList([{ kind: "section" }])).toBe(true);
    expect(isStructuredLineList([{ number: "1.1" }])).toBe(true);
    expect(isStructuredLineList([{ unit: "m²" }])).toBe(true);
  });

  it.each([
    [2, "fr", "2"],
    [1000, "fr", "1000"],
    [12.5, "fr", "12,5"],
    [12.5, "en", "12.5"],
    [0.333, "fr", "0,333"],
    [1234.567, "en", "1234.567"],
    [Number.NaN, "en", "0"],
  ])("formats %s in %s as %s", (quantity, locale, expected) => {
    expect(formatLineQuantity(quantity, locale)).toBe(expected);
  });
});
