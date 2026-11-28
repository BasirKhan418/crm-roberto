import { describe, expect, it } from "vitest";

import { computeQuoteLine, computeQuoteTotals } from "@/lib/quote-calculations";

describe("test runner sanity", () => {
  it("computes a quote line with VAT in cents", () => {
    const line = computeQuoteLine({ quantity: 2, unitPriceExcludingTax: 10000, vatRate: 17 });
    expect(line.totalExcludingTax).toBe(20000);
    expect(line.vatAmount).toBe(3400);
    expect(line.totalIncludingTax).toBe(23400);
    expect(line.discountPercentage).toBe(0);
  });

  it("derives the base price and discount amount from a discount percentage", () => {
    const line = computeQuoteLine({ quantity: 1, unitPriceExcludingTax: 9000, vatRate: 17, discountPercentage: 10 });
    expect(line.baseUnitPriceExcludingTax).toBe(10000);
    expect(line.discountAmountExcludingTax).toBe(1000);
    expect(line.totalExcludingTax).toBe(9000);
  });

  it("sums totals over lines", () => {
    const totals = computeQuoteTotals([
      { quantity: 2, unitPriceExcludingTax: 10000, vatRate: 17 },
      { quantity: 1, unitPriceExcludingTax: 9000, vatRate: 17, discountPercentage: 10 },
    ]);
    expect(totals.totalExcludingTax).toBe(29000);
    expect(totals.totalVat).toBe(3400 + 1530);
    expect(totals.totalIncludingTax).toBe(29000 + 4930);
  });
});
