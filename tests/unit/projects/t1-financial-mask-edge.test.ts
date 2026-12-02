/**
 * M06/T1: financial mask (M06-D5) edge cases beyond financial-mask.test.ts (lead): every M06_MONEY_PATHS entity on
 * the shape its route really returns (material, movement, PO, overview, timeline stock refs), arrays of arrays, paths
 * through missing / null / primitive intermediates, ObjectIds kept as the same instance and Dates as Dates, stripping
 * is idempotent and never adds keys, the write gate on nested lines, and look-alike keys that are NOT money stay.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import { M06_MONEY_KEYS, M06_MONEY_PATHS, stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";

const MONEY = new Set<string>([...M06_MONEY_KEYS, "totals"]);

/** Every key at any depth; with `withoutMoney`, money keys and everything below them are skipped. */
function keysOf(value: unknown, withoutMoney = false, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, withoutMoney, out));
  else if (value && typeof value === "object" && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId)) {
    for (const [key, item] of Object.entries(value)) {
      if (withoutMoney && MONEY.has(key)) continue;
      out.add(key);
      keysOf(item, withoutMoney, out);
    }
  }
  return out;
}

describe("every M06 entity shape loses its money and nothing else", () => {
  const id = new mongoose.Types.ObjectId();
  const at = new Date("2026-12-03T08:00:00.000Z");
  const shapes: Array<[string, unknown, readonly string[]]> = [
    ["material", { _id: id, name: "Sand", unit: "t", purchasePriceExclTax: 32.4, vatRate: 17, stockOnHand: 5, stockReserved: 1, available: 4, updatedAt: at }, M06_MONEY_PATHS.material],
    ["movement page", { items: [{ _id: id, type: "consumption", quantity: 2.5, unitCostExclTax: 4.15, occurredAt: at }], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }, M06_MONEY_PATHS.stockMovement],
    [
      "purchase order",
      { _id: id, number: "BC-2026-001", totalExclTax: 1, totalVat: 0.17, totalInclTax: 1.17, lines: [{ quantity: 1, vatRate: 17, unitPriceExclTax: 1, totalExclTax: 1, vatAmount: 0.17, totalInclTax: 1.17, receivedQty: 0 }], receipts: [] },
      M06_MONEY_PATHS.purchaseOrder,
    ],
    ["materials overview", { projectId: String(id), items: [{ requiredQty: 5, shortage: 1, available: 0, riskFlags: [] }], totals: { requiredExclTax: 10, reservedExclTax: 5, shortageExclTax: 2, consumedExclTax: 0 } }, M06_MONEY_PATHS.materialsOverview],
    [
      "timeline stock item",
      { items: [{ type: "stock", id: String(id), at: at.toISOString(), refs: { movementType: "receipt", quantity: 3, unitCostExclTax: 9.99, note: null } }], nextCursor: null },
      M06_MONEY_PATHS.stockMovement.map((path) => `items.refs.${path}`),
    ],
  ];

  it.each(shapes)("%s", (_label, value, paths) => {
    const stripped = stripMoney(value, paths);
    const after = keysOf(stripped);
    for (const key of after) expect(MONEY.has(key), key).toBe(false);
    expect([...after].sort()).toEqual([...keysOf(value, true)].sort());
    // Idempotent and never adds anything.
    expect(stripMoney(stripped, paths)).toEqual(stripped);
  });
});

describe("structure handling", () => {
  it("arrays of arrays and mixed arrays (primitives, null, nested objects)", () => {
    const value = { grid: [[{ totalExclTax: 1, q: 1 }], [null, 3, "x", { lines: [{ unitPriceExclTax: 2, q: 2 }] }]] };
    expect(stripMoney(value)).toEqual({ grid: [[{ q: 1 }], [null, 3, "x", { lines: [{ q: 2 }] }]] });
  });

  it("a path through a missing, null or primitive intermediate is ignored", () => {
    expect(stripMoney({ lines: null, a: 1 }, ["lines.unitPriceExclTax"])).toEqual({ lines: null, a: 1 });
    expect(stripMoney({ a: 1 }, ["lines.unitPriceExclTax", "x.y.z"])).toEqual({ a: 1 });
    expect(stripMoney({ lines: "text" }, ["lines.length"])).toEqual({ lines: "text" });
    expect(stripMoney({ lines: [1, 2] }, ["lines.foo"])).toEqual({ lines: [1, 2] });
  });

  it("ObjectIds are kept as the same instance; Dates stay Dates with the same instant", () => {
    const id = new mongoose.Types.ObjectId();
    const at = new Date("2026-12-03T08:00:00.000Z");
    const stripped = stripMoney({ _id: id, at, nested: [{ id, at, unitCostExclTax: 1 }] }) as { _id: unknown; at: Date; nested: Array<{ id: unknown; at: Date }> };
    expect(stripped._id).toBe(id);
    expect(stripped.nested[0].id).toBe(id);
    expect(stripped.at).toBeInstanceOf(Date);
    expect(stripped.at.getTime()).toBe(at.getTime());
  });

  it("look-alike keys that are not M06 money stay (quantities, rates, flags, *Qty, valueCount)", () => {
    const value = { vatRate: 17, totalQty: 3, receivedQty: 1, totalExclTaxLabel: "x", priceVisible: false, valueCount: 2, unitCost: "n/a" };
    expect(stripMoney(value)).toEqual(value);
  });

  it("a top-level array input is stripped item by item and the input is untouched", () => {
    const input = [{ purchasePriceExclTax: 1, name: "a" }, { purchasePriceExclTax: 2, name: "b" }];
    const copy = JSON.parse(JSON.stringify(input));
    expect(stripMoney(input)).toEqual([{ name: "a" }, { name: "b" }]);
    expect(input).toEqual(copy);
  });
});

describe("withoutHiddenMoney (write gate)", () => {
  it("drops every M06 money key of the top level and of each line; non-object lines are kept", () => {
    const input = Object.fromEntries([...M06_MONEY_KEYS.map((key) => [key, 1]), ["quantity", 2], ["lines", [{ quantity: 1, ...Object.fromEntries(M06_MONEY_KEYS.map((key) => [key, 3])) }, "raw", 7]]]);
    expect(withoutHiddenMoney(input, false)).toEqual({ quantity: 2, lines: [{ quantity: 1 }, "raw", 7] });
  });

  it("lines that are not an array are left as they are; the input object is never mutated", () => {
    const input = { lines: { unitPriceExclTax: 1 }, unitPriceExclTax: 4 };
    expect(withoutHiddenMoney(input, false)).toEqual({ lines: { unitPriceExclTax: 1 } });
    expect(input.unitPriceExclTax).toBe(4);
  });
});
