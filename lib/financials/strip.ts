/**
 * M03/B1 (00-GROUND-RULES §4.1): server-side money stripping. Every project / task / time / document /
 * catalogue / user / profitability / work item (M04) response goes through stripFinancials() before it leaves the API.
 * Without `projectFinancials:view` the money keys are REMOVED (never zeroed), so the UI renders nothing.
 *
 * Two layers:
 *  1. explicit paths per entity (e.g. project → budget.amountExclTax);
 *  2. for Business Center entities only: any key, at any depth, whose name is a money name (…Excl…, …Incl…,
 *     …Cents, price, cost, margin, revenue, amount, total*, *Vat), except inside `customFields`/`workflowHistory`.
 *     Catalogue and user responses only lose their explicit cost paths (their sale prices are not project
 *     financials and stay governed by the catalogue/users permissions).
 */

export const FINANCIAL_ENTITY_TYPES = [
  "project",
  "projectSummary",
  "task",
  "timeEntry",
  "document",
  "catalogue",
  "user",
  "calendarItem",
  "workItem",
] as const;
export type FinancialEntityType = (typeof FINANCIAL_ENTITY_TYPES)[number];

/** Explicit money paths per entity (dot paths). Removed even if the generic rule would miss them. */
export const FINANCIAL_PATHS: Record<FinancialEntityType, readonly string[]> = {
  project: ["budget.amountExclTax", "budget.estimatedCostExclTax", "budget.amendmentsExclTax", "budget.initialExclTax", "budget.contractExclTax"],
  projectSummary: ["budget.amountExclTax", "budget.estimatedCostExclTax", "totals"],
  task: [],
  timeEntry: ["costRateSnapshot", "cost"],
  document: [],
  catalogue: ["costPriceExcludingTax", "marginPct"],
  user: ["hourlyCostRate"],
  calendarItem: [],
  // M04/B6: lib/work-items/serialize.ts (unit price, VAT rate and contract amount; quantities stay).
  workItem: ["unitPriceExcludingTax", "vatRate", "contractAmountExcludingTax"],
};

/** Entities stripped by explicit paths only. */
const EXPLICIT_ONLY = new Set<FinancialEntityType>(["catalogue", "user"]);

/** Money key names (camelCase). Non-money keys such as `hours`, `budget.hours`, `status` never match. */
const MONEY_KEY = /(Excl|Incl|Cents|[Pp]rice|[Cc]ost|[Mm]argin|[Rr]evenue|[Aa]mount|Vat$|^vat|^total(?!Hours|Count|Items|Pages|$)|^budgetUsedPct$)/;

/** Containers whose content is user data, never financial structure. */
const OPAQUE_KEYS = new Set(["customFields", "workflowHistory"]);

export function isMoneyKey(key: string): boolean {
  return MONEY_KEY.test(key);
}

function deletePath(target: Record<string, unknown>, path: string) {
  const parts = path.split(".");
  let cursor: unknown = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    if (!cursor || typeof cursor !== "object") return;
    cursor = (cursor as Record<string, unknown>)[parts[index]];
  }
  if (cursor && typeof cursor === "object" && !Array.isArray(cursor)) {
    delete (cursor as Record<string, unknown>)[parts[parts.length - 1]];
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Deep copy without money keys (ObjectIds, Dates and other class instances are kept as they are). */
function stripDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDeep);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (isMoneyKey(key)) continue;
    out[key] = OPAQUE_KEYS.has(key) ? child : stripDeep(child);
  }
  return out;
}

/** Copy of the top level and of nested plain objects (so deletePath never mutates the caller's object). */
function structuredCloneShallow(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(structuredCloneShallow);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, structuredCloneShallow(child)]));
}

/**
 * Returns `doc` unchanged when the caller can view financials; otherwise a copy without any money field.
 * Works on lean documents, plain objects and arrays of them.
 */
export function stripFinancials<T>(entityType: FinancialEntityType, doc: T, canViewFinancials: boolean): T {
  if (canViewFinancials || doc === null || doc === undefined) return doc;
  if (Array.isArray(doc)) return doc.map((item) => stripFinancials(entityType, item, false)) as T;
  if (!isPlainObject(doc)) return doc;
  const copy = (EXPLICIT_ONLY.has(entityType) ? structuredCloneShallow(doc) : stripDeep(doc)) as Record<string, unknown>;
  for (const path of FINANCIAL_PATHS[entityType]) deletePath(copy, path);
  return copy as T;
}
