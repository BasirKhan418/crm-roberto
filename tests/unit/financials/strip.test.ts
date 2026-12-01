import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import { FINANCIAL_ENTITY_TYPES, isMoneyKey, stripFinancials } from "@/lib/financials/strip";

const MONEY_KEYS = [
  "amountExclTax",
  "totalExcludingTax",
  "totalIncludingTax",
  "totalVat",
  "vatRate",
  "amountExclVatCents",
  "amountInclVatCents",
  "unitPriceExcludingTax",
  "priceExcludingTax",
  "costPriceExcludingTax",
  "costRateSnapshot",
  "hourlyCostRate",
  "labourCost",
  "totalCost",
  "margin",
  "marginPct",
  "revenue",
  "quotesExclTax",
  "budgetUsedPct",
];
const KEPT_KEYS = ["hours", "status", "name", "number", "total", "totalPages", "totalHours", "dueDate", "paymentStatus", "budget", "page"];

/** Every key of a nested value (arrays and objects). */
function allKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, out));
  else if (value && typeof value === "object" && !(value instanceof mongoose.Types.ObjectId) && !(value instanceof Date)) {
    for (const [key, child] of Object.entries(value)) {
      out.add(key);
      allKeys(child, out);
    }
  }
  return out;
}

describe("stripFinancials (M03/B1)", () => {
  it.each(MONEY_KEYS)("%s is a money key", (key) => expect(isMoneyKey(key)).toBe(true));
  it.each(KEPT_KEYS)("%s is not a money key", (key) => expect(isMoneyKey(key)).toBe(false));

  it("removes budget.amountExclTax and keeps budget.hours on a project", () => {
    const id = new mongoose.Types.ObjectId();
    const project = { _id: id, name: "P", budget: { amountExclTax: 1000, hours: 40 }, startDate: new Date("2026-01-01") };
    const stripped = stripFinancials("project", project, false);
    expect(stripped).toEqual({ _id: id, name: "P", budget: { hours: 40 }, startDate: new Date("2026-01-01") });
    expect(project.budget.amountExclTax).toBe(1000); // input untouched
  });

  it("removes every money key at any depth of a project summary (links, totals)", () => {
    const summary = {
      project: { budget: { amountExclTax: 5, hours: 2 }, name: "x" },
      counts: { quotes: 1, invoices: 1 },
      links: {
        quotes: [{ _id: "q", quoteNumber: "DEV-1", totalExcludingTax: 10, status: "accepted" }],
        invoices: [{ _id: "i", invoiceNumber: "FAC-1", totalExcludingTax: 12, totalIncludingTax: 14 }],
        expenses: [{ _id: "e", amountExclVatCents: 100, paymentStatus: "unpaid" }],
      },
      totals: { quotesExclTax: 10, invoicesExclTax: 12, expensesExclTax: 1 },
    };
    const stripped = stripFinancials("projectSummary", summary, false);
    const keys = allKeys(stripped);
    for (const key of MONEY_KEYS) expect(keys.has(key)).toBe(false);
    expect(keys.has("totals")).toBe(false);
    expect(stripped.links.quotes[0]).toEqual({ _id: "q", quoteNumber: "DEV-1", status: "accepted" });
    expect(stripped.counts).toEqual({ quotes: 1, invoices: 1 });
  });

  it("returns the document unchanged with projectFinancials", () => {
    const doc = { budget: { amountExclTax: 1 } };
    expect(stripFinancials("project", doc, true)).toBe(doc);
  });

  it("never looks inside customFields or workflowHistory", () => {
    const doc = { customFields: { amount: { value: 3, unit: "m²" }, totalCost: 4 }, workflowHistory: [{ to: "x", amount: 1 }] };
    expect(stripFinancials("task", doc, false)).toEqual(doc);
  });

  it("strips arrays item by item and passes null/undefined/scalars through", () => {
    expect(stripFinancials("timeEntry", [{ hours: 2, costRateSnapshot: 50, cost: 100 }], false)).toEqual([{ hours: 2 }]);
    expect(stripFinancials("project", null, false)).toBeNull();
    expect(stripFinancials("project", undefined, false)).toBeUndefined();
    expect(stripFinancials("project", "text", false)).toBe("text");
  });

  it("catalogue and user responses only lose their cost fields (sale price stays)", () => {
    expect(stripFinancials("catalogue", { name: "Tile", priceExcludingTax: 20, costPriceExcludingTax: 12, marginPct: 40 }, false)).toEqual({
      name: "Tile",
      priceExcludingTax: 20,
    });
    expect(stripFinancials("user", { name: "Ana", hourlyCostRate: 45 }, false)).toEqual({ name: "Ana" });
  });

  it("covers every declared entity type", () => {
    for (const type of FINANCIAL_ENTITY_TYPES) {
      expect(stripFinancials(type, { name: "n" }, false)).toEqual({ name: "n" });
    }
  });
});
