/**
 * M04/B6: quote lines → work items (pure) and the work item serializer (money keys absent without financials).
 */
import { describe, expect, it } from "vitest";

import { serializeWorkItem } from "@/lib/projects/serialize-work-item";
import { buildWorkItemsFromQuoteLines, materialsPlanFromQuoteLines, type QuoteLineForWorkItem } from "@/lib/work-items/from-quote";

const line = (id: string, extra: Partial<QuoteLineForWorkItem> = {}): QuoteLineForWorkItem => ({
  _id: id,
  name: id,
  quantity: 2,
  unitPriceExcludingTax: 1000,
  vatRate: 17,
  totalExcludingTax: 2000,
  ...extra,
});

describe("buildWorkItemsFromQuoteLines", () => {
  it("legacy lines (no kind/level) become items at level 0 without parent", () => {
    let n = 0;
    const drafts = buildWorkItemsFromQuoteLines([line("a"), line("b", { level: Number.NaN })], () => `id${n++}`);
    expect(drafts.map((draft) => [draft.kind, draft.level, draft.parentId, draft.order, draft.contractAmountExcludingTax])).toEqual([
      ["item", 0, null, 0, 2000],
      ["item", 0, null, 1, 2000],
    ]);
  });

  it("nests by level, skips subtotals, zeroes non-items, clamps levels and truncates long text", () => {
    let n = 0;
    const drafts = buildWorkItemsFromQuoteLines(
      [
        line("s1", { kind: "section", level: 0, number: "1" }),
        line("s11", { kind: "section", level: 1, number: "1.1" }),
        line("i", { kind: "item", level: 9, unit: "x".repeat(30), name: "d".repeat(4100) }),
        line("t", { kind: "subtotal", level: 2 }),
        line("n", { kind: "note", level: 1 }),
        line("s2", { kind: "section", level: -3 }),
      ],
      () => `id${n++}`
    );
    expect(drafts.map((draft) => [draft.sourceQuoteLineId, draft.level, draft.parentId])).toEqual([
      ["s1", 0, null],
      ["s11", 1, "id0"],
      ["i", 6, "id1"],
      ["n", 1, "id0"],
      ["s2", 0, null],
    ]);
    expect(drafts[2].unit).toHaveLength(20);
    expect(drafts[2].description).toHaveLength(4000);
    expect(drafts[3]).toMatchObject({ contractQuantity: 0, unitPriceExcludingTax: 0, vatRate: 0, contractAmountExcludingTax: 0 });
  });

  it("materials plan: only item lines whose catalogue item is a product", () => {
    const lines = [
      { ...line("p", { number: "1", unit: "t" }), productId: "prod" },
      { ...line("s"), productId: "serv" },
      { ...line("x") },
      { ...line("sec", { kind: "section" }), productId: "prod" },
    ];
    expect(materialsPlanFromQuoteLines(lines, new Set(["prod"]))).toEqual([{ description: "p", unit: "t", quantity: 2, note: "1" }]);
    // Legacy product lines without unit or number get empty strings.
    expect(materialsPlanFromQuoteLines([{ ...line("q", { unit: null, number: null }), productId: "prod" }], new Set(["prod"]))).toEqual([
      { description: "q", unit: "", quantity: 2, note: "" },
    ]);
  });
});

describe("serializeWorkItem", () => {
  const row = {
    _id: "w",
    companyId: "c",
    projectId: "p",
    kind: "item" as const,
    order: 0,
    description: "d",
    status: "not_started" as const,
    unitPriceExcludingTax: 9500,
    vatRate: 17,
    contractAmountExcludingTax: 118750,
  };

  it("removes the money keys (absent, not null) without projectFinancials and fills defaults", () => {
    const view = serializeWorkItem(row, false);
    expect(Object.keys(view)).not.toEqual(expect.arrayContaining(["unitPriceExcludingTax"]));
    expect(view).not.toHaveProperty("vatRate");
    expect(view).not.toHaveProperty("contractAmountExcludingTax");
    expect(view).toMatchObject({ number: null, level: 0, parentId: null, unit: null, contractQuantity: 0, instructions: "", completedQuantity: 0, completedPercent: 0, updatedAt: null, sourceQuoteId: null });
  });

  it("keeps them with projectFinancials (missing money → 0)", () => {
    expect(serializeWorkItem(row, true)).toMatchObject({ unitPriceExcludingTax: 9500, vatRate: 17, contractAmountExcludingTax: 118750 });
    expect(serializeWorkItem({ ...row, unitPriceExcludingTax: null, vatRate: null, contractAmountExcludingTax: null, updatedAt: new Date("2026-12-02T00:00:00Z") }, true)).toMatchObject({
      unitPriceExcludingTax: 0,
      vatRate: 0,
      contractAmountExcludingTax: 0,
      updatedAt: "2026-12-02T00:00:00.000Z",
    });
  });
});
