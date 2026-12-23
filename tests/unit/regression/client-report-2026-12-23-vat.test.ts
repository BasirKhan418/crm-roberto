/** Client list 23 Dec 2026 §2: one VAT rule for the tender, the quote, its PDF and the invoice; documents already out never move. */
import { describe, expect, it } from "vitest";

import { amendmentTotals } from "@/lib/construction/project-finance";
import { computeOrderTotals } from "@/lib/materials/po-totals";
import { computeQuotePdfLines } from "@/lib/pdf/quote-pdf-data";
import { quoteVatRows } from "@/lib/pdf/QuotePdfTemplate";
import { computeQuoteLine, computeQuoteTotals, keepIssuedTotals } from "@/lib/quote-calculations";
import { quoteExpiryDate, scheduleAmounts } from "@/lib/quotes/terms";
import { computeTenderPricing } from "@/lib/tenders/pricing";

// Deterministic pseudo-random figures.
function random(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % max;
  };
}
const quoteLines = (seed: number, count: number, rates: number[]) => {
  const next = random(seed);
  return Array.from({ length: count }, (_, index) => ({ kind: "item", name: `L${index}`, quantity: (next(90000) + 1) / 100, unitPriceExcludingTax: next(90000) + 1, baseUnitPriceExcludingTax: 0, discountPercentage: 0, vatRate: rates[index % rates.length] }));
};

describe("VAT computed once per rate", () => {
  it("tender total = quote total = PDF total, whatever the lines", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const lines = quoteLines(seed, 3 + (seed % 30), [17]);
      const tender = computeTenderPricing(lines.map((line, index) => ({ rowId: String(index), kind: "item", quantity: line.quantity, unitPriceExcludingTax: line.unitPriceExcludingTax })) as never, [], { vatRate: 17 });
      const quote = computeQuoteTotals(lines);
      expect(quote.totalExcludingTax).toBe(tender.offerExclTax);
      expect(quote.totalVat).toBe(tender.vatCents);
      expect(computeQuotePdfLines({ lineItems: lines } as never).totals.totalIncludingTax).toBe(tender.offerInclTax);
    }
  });

  it("several rates: the printed VAT rows add up to the VAT of the quote", () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const lines = quoteLines(seed, 12, [3, 8, 17]);
      const { totals } = computeQuotePdfLines({ lineItems: lines } as never);
      const rows = quoteVatRows({ vatByRate: totals.vatByRate, lineItems: [] });
      expect(rows.map((row) => row.rate)).toEqual([3, 8, 17]);
      expect(rows.reduce((sum, row) => sum + row.vatAmount, 0)).toBe(totals.totalVat);
      for (const row of totals.vatByRate) expect(row.vat).toBe(Math.round((row.base * row.rate) / 100));
    }
  });

  it("orders and amendments follow the same rule", () => {
    // Three lines of 0,33 €: 3 × 0,06 = 0,18 € line by line, 0,17 € on the total.
    expect(computeOrderTotals([1, 2, 3].map(() => ({ totalExclTax: 0.33, vatRate: 17 })))).toEqual({ totalExclTax: 0.99, totalVat: 0.17, totalInclTax: 1.16 });
    expect(amendmentTotals([1, 2, 3].map(() => ({ totalExclTax: 33, vatRate: 17 })))).toEqual({ netExclTax: 99, vat: 17, netInclTax: 116 });
  });
});

describe("a document already out keeps its amounts", () => {
  const lines = [1, 2, 3].map(() => ({ kind: "item", quantity: 1, unitPriceExcludingTax: 33, vatRate: 17 }));
  const computed = computeQuoteTotals(lines);
  const stored = { totalExcludingTax: 99, totalVat: 18, totalIncludingTax: 117 };

  it("sent quote: stored VAT; draft: current rule", () => {
    expect(computed.totalVat).toBe(17);
    const lineItems = lines.map((line) => ({ ...line, name: "x", baseUnitPriceExcludingTax: 33, discountPercentage: 0 }));
    const sent = computeQuotePdfLines({ lineItems, status: "sent", ...stored } as never).totals;
    expect(sent).toMatchObject({ totalVat: 18, totalIncludingTax: 117 });
    expect(sent.vatByRate).toEqual([{ rate: 17, base: 99, vat: 18 }]);
    expect(computeQuotePdfLines({ lineItems, status: "draft", ...stored } as never).totals.totalVat).toBe(17);
  });

  it("only a rounding difference is kept, never a stale total", () => {
    expect(keepIssuedTotals(computed, { totalExcludingTax: 99, totalVat: 60, totalIncludingTax: 159 }, 3).totalVat).toBe(17);
    expect(keepIssuedTotals(computed, { totalExcludingTax: 50, totalVat: 18, totalIncludingTax: 68 }, 3).totalVat).toBe(17);
    expect(keepIssuedTotals(computed, {}, 3).totalVat).toBe(17);
  });

  it("a line still carries its own rounded VAT", () => {
    expect(computeQuoteLine(lines[0]).vatAmount).toBe(6);
  });
});

describe("terms", () => {
  it("90 days configured → 90 days", () => {
    expect(quoteExpiryDate("2026-12-23T00:00:00.000Z", 90).toISOString().slice(0, 10)).toBe("2027-03-23");
    expect(quoteExpiryDate("2026-12-23T00:00:00.000Z", null).toISOString().slice(0, 10)).toBe("2027-01-22");
  });
  it("the steps of the schedule add up to the total", () => {
    for (const total of [1, 100, 10001, 946972]) expect(scheduleAmounts(total, [33.33, 33.33, 33.34]).reduce((sum, amount) => sum + amount, 0)).toBe(total);
  });
});
