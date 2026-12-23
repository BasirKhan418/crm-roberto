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
      forecasts: [{ contractExclTax: 40000, estimatedCostExclTax: 20000 }],
    });
    expect(result).toEqual({
      revenue: 10000,
      invoiced: true,
      labourHours: 16,
      hoursWithoutRate: 0,
      labourCost: 840,
      expenses: 1500.5,
      materials: 0,
      purchases: 0,
      totalCost: 2340.5,
      margin: 7659.5,
      marginPct: 76.6,
      contractValue: 40000,
      estimatedCost: 20000,
      projectedMargin: 20000,
      projectedMarginPct: 50,
      projectedCount: 1,
      budgetUsedPct: 11.7,
      missingRates: false,
    });
  });

  it("has no actual margin while nothing is invoiced, whatever the costs (client list 23 Dec 2026 §5)", () => {
    const result = computeProjectProfitability({ revenueExclTax: 0, labour: [{ hours: 2, rate: 50 }], expensesExclTax: 0 });
    expect(result.marginPct).toBeNull();
    expect(result.margin).toBeNull();
    expect(computeProjectProfitability({ revenueExclTax: 0, invoiced: true, labour: [{ hours: 2, rate: 50 }], expensesExclTax: 0 })).toMatchObject({ margin: -100, marginPct: null });
    expect(result.budgetUsedPct).toBeNull();
  });

  it("has no actual margin before the first cost: an advance invoice is not a 100 % margin", () => {
    const base = { labour: [], forecasts: [{ contractExclTax: 28857, estimatedCostExclTax: 20000 }] };
    expect(computeProjectProfitability({ ...base, revenueExclTax: 8657.1, expensesExclTax: 0 })).toMatchObject({ invoiced: true, margin: null, marginPct: null, projectedMargin: 8857 });
    expect(computeProjectProfitability({ ...base, revenueExclTax: 8657.1, expensesExclTax: 657.1 })).toMatchObject({ margin: 8000 });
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

  it("the client's case: a 100,000 contract with 700 of costs is not a 99.3 % margin", () => {
    const start = { revenueExclTax: 0, labour: [], expensesExclTax: 700 };
    expect(computeProjectProfitability({ ...start, forecasts: [{ contractExclTax: 100000, estimatedCostExclTax: null }] })).toMatchObject({
      margin: null, marginPct: null, projectedMargin: null, projectedMarginPct: null, budgetUsedPct: null, contractValue: 100000,
    });
    expect(computeProjectProfitability({ ...start, forecasts: [{ contractExclTax: 100000, estimatedCostExclTax: 70000 }] })).toMatchObject({
      margin: null, projectedMargin: 30000, projectedMarginPct: 30, budgetUsedPct: 1,
    });
  });

  it("several projects: the forecast only covers those with a contract and a cost budget", () => {
    const result = computeProjectProfitability({
      revenueExclTax: 500, labour: [], expensesExclTax: 100,
      forecasts: [{ contractExclTax: 1000, estimatedCostExclTax: 600 }, { contractExclTax: 3000, estimatedCostExclTax: null }, { contractExclTax: null, estimatedCostExclTax: 50 }],
    });
    expect(result).toMatchObject({ contractValue: 4000, estimatedCost: 650, projectedMargin: 400, projectedMarginPct: 40, projectedCount: 1, budgetUsedPct: null });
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
      forecasts: [{ contractExclTax: 100, estimatedCostExclTax: 0 }],
    });
    expect(result).toMatchObject({ revenue: 0, expenses: 0, labourHours: 0, labourCost: 0, budgetUsedPct: null, marginPct: null });
    expect(computeProjectProfitability({ revenueExclTax: 1, labour: [], expensesExclTax: 0, forecasts: [{ contractExclTax: null, estimatedCostExclTax: null }] }).budgetUsedPct).toBeNull();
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
    // M03-D70: a line pre-summed by the database carries its rounded cost; hours × rate is not recomputed.
    [{ hours: 15.75, rate: 45.02, cost: 709.07 }, 709.07],
    [{ hours: 2, rate: 10, cost: 20.004999 }, 20],
    [{ hours: 2, rate: null, cost: 20 }, 0],
    [{ hours: 2, rate: 10, cost: Number.NaN }, 20],
  ])("%o → %d", (line, cost) => {
    expect(labourLineCost(line)).toBe(cost);
  });

  it("a pre-summed line counts its total hours once and its cost as given", () => {
    const result = computeProjectProfitability({
      revenueExclTax: 1000,
      labour: [
        { hours: 15.75, rate: 45.02, cost: 709.07 },
        { hours: 3, rate: null, cost: 0 },
      ],
      expensesExclTax: 0,
    });
    expect(result).toMatchObject({ labourHours: 18.75, hoursWithoutRate: 3, labourCost: 709.07, totalCost: 709.07, margin: 290.93, missingRates: true });
  });
});
