/**
 * M03/B6: basic project profitability (pure, client-safe). Money in EUR excl. VAT, rounded with lib/money.ts:
 * each labour line once (hours × rate, per entry), then sums once.
 *
 * - Labour: hours × costRateSnapshot. Client report 17 Dec 2026 (R2): a null snapshot falls back to the worker's
 *   current hourlyCostRate (effectiveCostRate below; the repositories apply it before building LabourLines). An entry
 *   with neither counts in `hoursWithoutRate` with cost 0, and `missingRates` is set so the UI can warn.
 * - Materials and purchases stay 0 until M06 (inputs exist so M06 only feeds them).
 * - Client list 23 Dec 2026 §5: two margins, never mixed.
 *   Actual = invoiced revenue − recorded costs, null while nothing is invoiced (a contract compared with the first few
 *   costs read as « 99,3 % »). Projected = contract incl. signed amendments − estimated cost budget, null until the cost
 *   budget is entered. budgetUsedPct = recorded costs ÷ estimated cost budget, never ÷ the sales value.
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

/** Contract value (excl. VAT, signed amendments included) and estimated cost of one project; null = not known. */
export type ProjectForecast = { contractExclTax: number | null; estimatedCostExclTax: number | null };

export type ProfitabilityInput = {
  /** Invoices minus credit notes. */
  revenueExclTax: number;
  /** At least one invoice counts in the period (default: the revenue is not 0). */
  invoiced?: boolean;
  labour: readonly LabourLine[];
  expensesExclTax: number;
  materialsExclTax?: number;
  purchasesExclTax?: number;
  /** One entry per project summed here (none when the grouping has no contract, e.g. months). */
  forecasts?: readonly ProjectForecast[];
};

export type ProfitabilityResult = {
  revenue: number;
  invoiced: boolean;
  labourHours: number;
  hoursWithoutRate: number;
  labourCost: number;
  expenses: number;
  materials: number;
  purchases: number;
  totalCost: number;
  /** Actual margin: invoiced − recorded costs; null while nothing is invoiced or no cost is recorded. */
  margin: number | null;
  marginPct: number | null;
  contractValue: number | null;
  estimatedCost: number | null;
  /** Projected margin of the projects that have both a contract value and a cost budget (`projectedCount` of them). */
  projectedMargin: number | null;
  projectedMarginPct: number | null;
  projectedCount: number;
  budgetUsedPct: number | null;
  missingRates: boolean;
};

function finite(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** An amount that exists: > 0, else null (0 or empty = not defined). */
function positive(value: number | null | undefined): number | null {
  const amount = roundMoney(finite(value));
  return amount > 0 ? amount : null;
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
  const invoiced = input.invoiced ?? revenue !== 0;
  // An advance invoice before any cost would read « 100 % »: no better than the 99,3 % of the client list.
  const margin = invoiced && totalCost !== 0 ? roundMoney(revenue - totalCost) : null;

  const forecasts = input.forecasts ?? [];
  const contracts = forecasts.map((item) => positive(item.contractExclTax)).filter((value): value is number => value !== null);
  const costs = forecasts.map((item) => positive(item.estimatedCostExclTax)).filter((value): value is number => value !== null);
  const complete = forecasts.flatMap((item) => {
    const contract = positive(item.contractExclTax);
    const cost = positive(item.estimatedCostExclTax);
    return contract === null || cost === null ? [] : [{ contract, cost }];
  });
  const projectedContract = sumMoney(complete.map((item) => item.contract));
  const projectedMargin = complete.length > 0 ? roundMoney(projectedContract - sumMoney(complete.map((item) => item.cost))) : null;
  const estimatedCost = costs.length > 0 ? sumMoney(costs) : null;
  // Costs of a project without a cost budget cannot be compared with the budget of the others.
  const comparable = estimatedCost !== null && costs.length === forecasts.length;

  return {
    revenue,
    invoiced,
    labourHours: roundQty(labourHours),
    hoursWithoutRate: roundQty(hoursWithoutRate),
    labourCost,
    expenses,
    materials,
    purchases,
    totalCost,
    margin,
    marginPct: margin === null || revenue === 0 ? null : roundMoney((margin / revenue) * 100),
    contractValue: contracts.length > 0 ? sumMoney(contracts) : null,
    estimatedCost,
    projectedMargin,
    projectedMarginPct: projectedMargin === null ? null : roundMoney((projectedMargin / projectedContract) * 100),
    projectedCount: complete.length,
    budgetUsedPct: comparable ? roundMoney((totalCost / estimatedCost) * 100) : null,
    missingRates: hoursWithoutRate > 0,
  };
}
