/**
 * M03/B6: lib/profitability/compute.ts (100 % branches): zero revenue, negative margin, missing rates,
 * estimated revenue, budget, per-entry rounding, invalid numbers.
 */
import { describe, expect, it } from "vitest";

import { computeProjectProfitability, labourLineCost } from "@/lib/profitability/compute";

describe("computeProjectProfitability", () => {
  it("computes revenue, labour, expenses, totals, margin and budget use", () => {
    const result = computeProjectProfitability({
      revenueExclTax: 10000,
      labour: [{ hours: 8, rate: 45 }, { hours: 4, rate: 60, count: 2 }],
      expensesExclTax: 1500.5,
      materialsExclTax: 0,
      purchasesExclTax: 0,
      budgetExclTax: 20000,
    });
    expect(result).toEqual({
      revenue: 10000,
      revenueEstimated: false,
      labourHours: 16,
      hoursWithoutRate: 0,
      labourCost: 840,
      expenses: 1500.5,
      materials: 0,
      purchases: 0,
      totalCost: 2340.5,
      margin: 7659.5,
      marginPct: 76.6,
      budgetUsedPct: 11.7,
      missingRates: false,
    });
  });

  it("returns marginPct null when revenue is 0 (no division by zero)", () => {
    const result = computeProjectProfitability({ revenueExclTax: 0, labour: [{ hours: 2, rate: 50 }], expensesExclTax: 0 });
    expect(result.marginPct).toBeNull();
    expect(result.margin).toBe(-100);
    expect(result.budgetUsedPct).toBeNull();
  });

  it("returns a negative margin when costs exceed revenue", () => {
    const result = computeProjectProfitability({ revenueExclTax: 1000, labour: [], expensesExclTax: 1250, materialsExclTax: 100, purchasesExclTax: 50 });
    expect(result).toMatchObject({ totalCost: 1400, margin: -400, marginPct: -40 });
  });

  it("counts hours without a rate separately, at cost 0, and flags missingRates", () => {
    const result = computeProjectProfitability({
      revenueExclTax: 500,
      labour: [{ hours: 3, rate: null }, { hours: 1.5, rate: Number.NaN, count: 2 }, { hours: 2, rate: 40 }],
      expensesExclTax: 0,
    });
    expect(result).toMatchObject({ labourHours: 8, hoursWithoutRate: 6, labourCost: 80, missingRates: true });
  });

  it("keeps the estimated flag (revenue from accepted quotes)", () => {
    expect(computeProjectProfitability({ revenueExclTax: 900, revenueEstimated: true, labour: [], expensesExclTax: 0 }).revenueEstimated).toBe(true);
  });

  it("rounds each labour entry once, then sums (0.25 h × 45.10 = 11.28 per entry)", () => {
    const result = computeProjectProfitability({ revenueExclTax: 0, labour: [{ hours: 0.25, rate: 45.1, count: 3 }], expensesExclTax: 0 });
    expect(result.labourCost).toBe(33.84);
  });

  it("treats non-finite amounts as 0 and ignores a budget ≤ 0", () => {
    const result = computeProjectProfitability({
      revenueExclTax: Number.NaN,
      labour: [{ hours: Number.POSITIVE_INFINITY, rate: 10 }],
      expensesExclTax: Number.NaN,
      budgetExclTax: 0,
    });
    expect(result).toMatchObject({ revenue: 0, expenses: 0, labourHours: 0, labourCost: 0, budgetUsedPct: null, marginPct: null });
    expect(computeProjectProfitability({ revenueExclTax: 1, labour: [], expensesExclTax: 0, budgetExclTax: null }).budgetUsedPct).toBeNull();
  });
});

describe("labourLineCost", () => {
  it.each([
    [{ hours: 7.5, rate: 45 }, 337.5],
    [{ hours: 7.5, rate: 45, count: 2 }, 675],
    [{ hours: 1, rate: null }, 0],
    [{ hours: 1, rate: Number.NaN }, 0],
    [{ hours: 1, rate: 10, count: -3 }, 0],
    [{ hours: 1, rate: 10, count: 2.9 }, 20],
  ])("%o → %d", (line, cost) => {
    expect(labourLineCost(line)).toBe(cost);
  });
});
