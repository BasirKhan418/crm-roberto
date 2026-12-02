/**
 * M06/B1.5: server-side money stripping for M06 payloads (materials, stock movements, requirements overview,
 * purchase orders, timeline). Keys are REMOVED (never zeroed) when the caller may not see costs, so the UI renders
 * nothing (00-GROUND-RULES §4.1, §7).
 *
 * Who may see M06 money (M06-D5): `canViewMaterialCost` in lib/materials/cost-access.ts
 * (catalogue:manage OR projectFinancials:view, the catalogue cost rule of M03-D66).
 */

/** The M06 money keys, removed at any depth (arrays included). */
export const M06_MONEY_KEYS = [
  "purchasePriceExclTax",
  "unitPriceExclTax",
  "unitCostExclTax",
  "totalExclTax",
  "vatAmount",
  "totalInclTax",
  "totalVat",
  "valueExclTax",
  "costExclTax",
] as const;

/** Explicit dot paths per M06 entity (removed even when nested under another name). */
export const M06_MONEY_PATHS = {
  material: ["purchasePriceExclTax"],
  stockMovement: ["unitCostExclTax"],
  purchaseOrder: ["totalExclTax", "totalVat", "totalInclTax", "lines.unitPriceExclTax", "lines.totalExclTax", "lines.vatAmount", "lines.totalInclTax"],
  materialsOverview: ["totals"],
} as const;

function deletePath(target: unknown, parts: string[]): void {
  if (Array.isArray(target)) {
    for (const item of target) deletePath(item, parts);
    return;
  }
  if (!target || typeof target !== "object") return;
  const record = target as Record<string, unknown>;
  const [head, ...rest] = parts;
  if (rest.length === 0) {
    delete record[head];
    return;
  }
  deletePath(record[head], rest);
}

function deleteMoneyKeys(target: unknown, keys: ReadonlySet<string>): void {
  if (Array.isArray(target)) {
    for (const item of target) deleteMoneyKeys(item, keys);
    return;
  }
  if (!target || typeof target !== "object" || target instanceof Date) return;
  const record = target as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (keys.has(key)) delete record[key];
    else deleteMoneyKeys(record[key], keys);
  }
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T;
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  if (typeof (value as { toHexString?: unknown }).toHexString === "function") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = clone(item);
  return out as T;
}

/**
 * Returns a copy of `obj` without the given dot paths and without every M06 money key at any depth.
 * `canView` true → `obj` is returned unchanged (same reference). The input is never mutated.
 */
export function stripMoney<T>(obj: T, paths: readonly string[] = [], canView = false): T {
  if (canView || obj === null || obj === undefined || typeof obj !== "object") return obj;
  const copy = clone(obj);
  for (const path of paths) deletePath(copy, path.split("."));
  deleteMoneyKeys(copy, new Set<string>(M06_MONEY_KEYS));
  return copy;
}

/**
 * M03-D66 write gate for M06 inputs: a caller who may not see a money field may not set it either. The keys are
 * dropped from the input (the stored value stays unchanged on update, the schema default on create).
 */
export function withoutHiddenMoney<T extends object>(input: T, canView: boolean, keys: readonly string[] = M06_MONEY_KEYS): T {
  if (canView) return input;
  const rest = { ...(input as Record<string, unknown>) };
  for (const key of keys) delete rest[key];
  if (Array.isArray(rest.lines)) {
    rest.lines = (rest.lines as unknown[]).map((line) => (line && typeof line === "object" ? withoutHiddenMoney(line as object, false, keys) : line));
  }
  return rest as T;
}
