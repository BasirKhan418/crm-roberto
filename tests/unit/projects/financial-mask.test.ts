/**
 * M06/B1.5: stripMoney removes the M06 money keys at any depth (arrays included) and the explicit paths, never
 * mutates its input, keeps non-money keys (quantities, statuses, ids, dates); withoutHiddenMoney drops hidden money
 * from inputs (M03-D66 write gate), including PO lines.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import { M06_MONEY_KEYS, M06_MONEY_PATHS, stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";

const po = () => ({
  _id: new mongoose.Types.ObjectId(),
  number: "BC-2026-001",
  status: "draft",
  expectedDeliveryDate: new Date("2026-12-20T00:00:00.000Z"),
  totalExclTax: 100,
  totalVat: 17,
  totalInclTax: 117,
  lines: [
    { _id: "l1", quantity: 2.5, receivedQty: 0, unit: "m²", unitPriceExclTax: 40, vatRate: 17, totalExclTax: 100, vatAmount: 17, totalInclTax: 117 },
    { _id: "l2", quantity: 1, receivedQty: 1, unit: "pcs", unitPriceExclTax: 0, vatRate: 17, totalExclTax: 0, vatAmount: 0, totalInclTax: 0 },
  ],
  receipts: [{ lines: [{ lineId: "l1", quantity: 1 }] }],
});

describe("stripMoney", () => {
  it("returns the same reference when the caller may see money", () => {
    const value = po();
    expect(stripMoney(value, M06_MONEY_PATHS.purchaseOrder, true)).toBe(value);
  });

  it("removes every money key of a PO, its lines included, and keeps quantities, statuses, ids and dates", () => {
    const value = po();
    const stripped = stripMoney(value, M06_MONEY_PATHS.purchaseOrder) as Record<string, unknown> & { lines: Array<Record<string, unknown>> };
    for (const key of ["totalExclTax", "totalVat", "totalInclTax"]) expect(stripped).not.toHaveProperty(key);
    for (const line of stripped.lines) {
      for (const key of ["unitPriceExclTax", "totalExclTax", "vatAmount", "totalInclTax"]) expect(line).not.toHaveProperty(key);
      expect(line).toHaveProperty("quantity");
      expect(line).toHaveProperty("receivedQty");
      expect(line).toHaveProperty("vatRate");
    }
    expect(stripped.number).toBe("BC-2026-001");
    expect(stripped.status).toBe("draft");
    expect(stripped.expectedDeliveryDate).toBeInstanceOf(Date);
    expect(String(stripped._id)).toBe(String(value._id));
    expect(stripped.receipts).toEqual(value.receipts);
  });

  it("never mutates its input", () => {
    const value = po();
    const before = JSON.stringify(value);
    stripMoney(value, M06_MONEY_PATHS.purchaseOrder);
    expect(JSON.stringify(value)).toBe(before);
  });

  it("removes a money key even when it is 0 (hidden, never zeroed)", () => {
    expect(stripMoney({ purchasePriceExclTax: 0, name: "Sand" })).toEqual({ name: "Sand" });
  });

  it.each(M06_MONEY_KEYS)("removes %s at depth 3 inside arrays", (key) => {
    const value = { a: [{ b: { [key]: 12.5, keep: 1 } }] };
    expect(stripMoney(value)).toEqual({ a: [{ b: { keep: 1 } }] });
  });

  it("removes explicit paths that are not money key names (overview totals)", () => {
    const value = { items: [{ requiredQty: 10, shortage: 2 }], totals: { reservedValue: 5 } };
    expect(stripMoney(value, M06_MONEY_PATHS.materialsOverview)).toEqual({ items: [{ requiredQty: 10, shortage: 2 }] });
  });

  it("keeps stock quantities and the movement type of a ledger entry", () => {
    const movement = { type: "receipt", quantity: 3.125, unitCostExclTax: 9.99, occurredAt: new Date(0) };
    expect(stripMoney(movement, M06_MONEY_PATHS.stockMovement)).toEqual({ type: "receipt", quantity: 3.125, occurredAt: new Date(0) });
  });

  it.each([null, undefined, 0, "text", true])("passes %s through unchanged", (value) => {
    expect(stripMoney(value)).toBe(value);
  });

  it("strips lists of materials", () => {
    expect(stripMoney([{ name: "A", purchasePriceExclTax: 1 }, { name: "B", purchasePriceExclTax: 2 }], M06_MONEY_PATHS.material)).toEqual([{ name: "A" }, { name: "B" }]);
  });
});

describe("withoutHiddenMoney (write gate, M03-D66)", () => {
  it("keeps the input when the caller may see money", () => {
    const input = { name: "Sand", purchasePriceExclTax: 4 };
    expect(withoutHiddenMoney(input, true)).toBe(input);
  });

  it("drops money keys and money inside lines, keeps everything else", () => {
    const input = { name: "Sand", purchasePriceExclTax: 4, lines: [{ quantity: 2, unitPriceExclTax: 3 }, null] };
    expect(withoutHiddenMoney(input, false)).toEqual({ name: "Sand", lines: [{ quantity: 2 }, null] });
    expect(input.purchasePriceExclTax).toBe(4);
  });

  it("only drops the listed keys when a key list is given", () => {
    expect(withoutHiddenMoney({ a: 1, purchasePriceExclTax: 2, unitCostExclTax: 3 }, false, ["purchasePriceExclTax"])).toEqual({ a: 1, unitCostExclTax: 3 });
  });
});
