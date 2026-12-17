/**
 * M03/B6: basic project profitability (pure, client-safe). Money in EUR excl. VAT, rounded with lib/money.ts:
 * each labour line once (hours × rate, per entry), then sums once.
 *
 * - Labour: hours × costRateSnapshot. Client report 17 Dec 2026 (R2): a null snapshot falls back to the worker's
 *   current hourlyCostRate (effectiveCostRate below; the repositories apply it before building LabourLines). An entry
 *   with neither counts in `hoursWithoutRate` with cost 0, and `missingRates` is set so the UI can warn.
 * - Materials and purchases stay 0 until M06 (inputs exist so M06 only feeds them).
 * - marginPct is null when revenue is 0 (no division by zero); budgetUsedPct is null without a budget.
 */
import { roundMoney, roundQty, sumMoney } from "@/lib/money";

/** Client report 17 Dec 2026 (R2): the entry's snapshot when numeric, else the worker's current rate, else null. */
export function effectiveCostRate(snapshot: number | null | undefined, userRate: number | null | undefined): number | null {
  if (typeof snapshot === "number" && Number.isFinite(snapshot)) return snapshot;
  if (typeof userRate === "number" && Number.isFinite(userRate)) return userRate;
  return null;
}

/**
 * `count` entries of `hours` each at `rate` €/h (null = the user had no cost rate).
 * M03-D70: `cost`, when set, is the line's cost already rounded per entry and summed (the database pre-sums
 * entries with labourCostCentsExpression in db/repository/profitability.ts); `hours` is then the line's total.
 */
export type LabourLine = { hours: number; rate: number | null; count?: number; cost?: number };

export type ProfitabilityInput = {
  revenueExclTax: number;
  /** Revenue comes from accepted quotes because no invoice is linked yet. */
  revenueEstimated?: boolean;
  labour: readonly LabourLine[];
  expensesExclTax: number;
  materialsExclTax?: number;
  purchasesExclTax?: number;
  budgetExclTax?: number | null;
};

export type ProfitabilityResult = {
  revenue: number;
  revenueEstimated: boolean;
  labourHours: number;
  hoursWithoutRate: number;
  labourCost: number;
  expenses: number;
  materials: number;
  purchases: number;
  totalCost: number;
  margin: number;
  marginPct: number | null;
  budgetUsedPct: number | null;
  missingRates: boolean;
};

function finite(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Cost of one labour line (rounded once per entry, then × count). Lines without a rate cost 0. */
export function labourLineCost(line: LabourLine): number {
  if (line.rate === null || !Number.isFinite(line.rate)) return 0;
  if (typeof line.cost === "number" && Number.isFinite(line.cost)) return roundMoney(line.cost);
  return roundMoney(roundMoney(finite(line.hours) * line.rate) * Math.max(0, Math.trunc(line.count ?? 1)));
}

export function computeProjectProfitability(input: ProfitabilityInput): ProfitabilityResult {
  let labourHours = 0;
  let hoursWithoutRate = 0;
  const labourCosts: number[] = [];
  for (const line of input.labour) {
    const hours = finite(line.hours) * Math.max(0, Math.trunc(line.count ?? 1));
    labourHours += hours;
    if (line.rate === null || !Number.isFinite(line.rate)) {
      hoursWithoutRate += hours;
    } else {
      labourCosts.push(labourLineCost(line));
    }
  }

  const revenue = roundMoney(finite(input.revenueExclTax));
  const labourCost = sumMoney(labourCosts);
  const expenses = roundMoney(finite(input.expensesExclTax));
  const materials = roundMoney(finite(input.materialsExclTax));
  const purchases = roundMoney(finite(input.purchasesExclTax));
  const totalCost = sumMoney([labourCost, expenses, materials, purchases]);
  const margin = roundMoney(revenue - totalCost);
  const budget = finite(input.budgetExclTax);

  return {
    revenue,
    revenueEstimated: Boolean(input.revenueEstimated),
    labourHours: roundQty(labourHours),
    hoursWithoutRate: roundQty(hoursWithoutRate),
    labourCost,
    expenses,
    materials,
    purchases,
    totalCost,
    margin,
    marginPct: revenue === 0 ? null : roundMoney((margin / revenue) * 100),
    budgetUsedPct: budget > 0 ? roundMoney((totalCost / budget) * 100) : null,
    missingRates: hoursWithoutRate > 0,
  };
}
