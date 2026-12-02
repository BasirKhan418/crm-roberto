/**
 * M04/B5: pure review logic (lib/tenders/review.ts): edit list checks, row edits, recompute, reset from snapshot.
 */
import { describe, expect, it } from "vitest";

import type { TenderRowRecord } from "@/db/repository/tender";
import { MAX_TENDER_ROWS } from "@/lib/tenders/constants";
import { applyRowEdits, itemsMissingQuantity, recomputeTenderRows, resetRowFromSnapshot, type TenderRowEdit } from "@/lib/tenders/review";

function row(rowId: string, kind: TenderRowRecord["kind"], extra: Partial<TenderRowRecord> = {}): TenderRowRecord {
  return {
    rowId,
    order: 0,
    originalOrder: 0,
    kind,
    number: null,
    level: 0,
    parentRowId: null,
    description: rowId,
    unit: kind === "item" ? "u" : null,
    unitNormalized: kind === "item" ? "u" : null,
    quantity: kind === "item" ? 1 : null,
    unitPriceExcludingTax: null,
    vatRate: null,
    sourceRef: { line: 1 },
    confidence: 0.6,
    issues: kind === "item" ? ["low_ocr_confidence"] : [],
    editedByUser: false,
    hidden: false,
    ...extra,
  };
}

const ROWS = [
  row("s", "section", { number: "1", originalOrder: 0, sourceRef: { line: 1 } }),
  row("a", "item", { number: "1.1", originalOrder: 1, sourceRef: { line: 2 } }),
  row("b", "item", { number: "1.2", originalOrder: 2, sourceRef: { line: 3 } }),
  row("n", "note", { originalOrder: 3, sourceRef: { line: 4 } }),
];

const edit = (source: TenderRowRecord, changes: Partial<TenderRowEdit> = {}): TenderRowEdit => ({
  rowId: source.rowId,
  kind: source.kind,
  number: source.number,
  description: source.description,
  unit: source.unit,
  quantity: source.quantity,
  unitPriceExcludingTax: source.unitPriceExcludingTax,
  vatRate: source.vatRate,
  hidden: source.hidden,
  ...changes,
});

describe("applyRowEdits", () => {
  it("refuses more than MAX_TENDER_ROWS rows", () => {
    const edits = Array.from({ length: MAX_TENDER_ROWS + 1 }, (_, index) => ({ rowId: `x${index}`, kind: "note" as const, description: "x" }));
    expect(applyRowEdits({ current: ROWS, snapshot: ROWS, edits })).toEqual({ ok: false, code: "tooManyRows", rowIds: [] });
  });

  it("a price or VAT change marks the row edited but keeps the extraction doubts", () => {
    const result = applyRowEdits({ current: ROWS, snapshot: ROWS, edits: ROWS.map((source) => edit(source, source.rowId === "a" ? { unitPriceExcludingTax: 1500, vatRate: 8 } : {})) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows[1]).toMatchObject({ unitPriceExcludingTax: 1500, vatRate: 8, editedByUser: true, confidence: 0.6, issues: ["low_ocr_confidence"] });
    expect(result.summary).toEqual({ rowCount: 4, edited: 1, added: 0, removed: 0, hidden: 0 });
  });

  it("a content edit clears the extraction doubts and sets the confidence to 1", () => {
    const result = applyRowEdits({ current: ROWS, snapshot: ROWS, edits: ROWS.map((source) => edit(source, source.rowId === "b" ? { unit: "m²" } : {})) });
    if (!result.ok) throw new Error("refused");
    expect(result.rows[2]).toMatchObject({ unit: "m²", unitNormalized: "m2", confidence: 1, issues: [], editedByUser: true });
  });

  it("an item turned into a note loses its quantity and prices; hiding counts as an edit", () => {
    const result = applyRowEdits({
      current: ROWS,
      snapshot: ROWS,
      edits: ROWS.map((source) => edit(source, source.rowId === "a" ? { kind: "note", unitPriceExcludingTax: 99, vatRate: 3 } : source.rowId === "b" ? { hidden: true } : {})),
    });
    if (!result.ok) throw new Error("refused");
    expect(result.rows[1]).toMatchObject({ kind: "note", quantity: null, unitPriceExcludingTax: null, vatRate: null });
    expect(result.rows[2]).toMatchObject({ hidden: true, editedByUser: true, issues: ["low_ocr_confidence"] });
    expect(result.summary).toMatchObject({ edited: 2, hidden: 1 });
  });

  it("a new row placed first inherits the location of the first kept row; without any kept row it has none", () => {
    const first = applyRowEdits({ current: ROWS, snapshot: ROWS, edits: [{ rowId: "new", kind: "note", description: "Intro" }, ...ROWS.map((source) => edit(source))] });
    if (!first.ok) throw new Error("refused");
    expect(first.rows[0]).toMatchObject({ rowId: "new", sourceRef: { line: 1 }, originalOrder: 0, editedByUser: true, confidence: 1 });

    const alone = applyRowEdits({ current: [], snapshot: [], edits: [{ rowId: "only", kind: "item", description: "x", quantity: 2, unit: "zz" }] });
    if (!alone.ok) throw new Error("refused");
    expect(alone.rows[0]).toMatchObject({ sourceRef: { page: null, sheet: null, cell: null, line: null }, originalOrder: 0, unitNormalized: null, quantity: 2 });
  });

  it("deleting a user-created row or an extracted note is allowed", () => {
    const current = [...ROWS, row("user", "item", { originalOrder: 2 })];
    const result = applyRowEdits({ current, snapshot: ROWS, edits: ROWS.filter((source) => source.rowId !== "n").map((source) => edit(source)) });
    expect(result.ok && result.summary.removed).toBe(2);
  });
});

describe("recomputeTenderRows", () => {
  it("numbering gaps, units and missing quantities are recomputed; hidden rows keep their values without parent", () => {
    const rows = [
      row("s", "section", { number: "1" }),
      row("a", "item", { number: "1.1", issues: [] }),
      row("c", "item", { number: "1.3", unit: "zz", quantity: null, issues: ["unit_unknown"] }),
      row("h", "item", { number: "1.4", hidden: true, level: 5, parentRowId: "s", issues: ["text_mismatch"] }),
    ];
    const result = recomputeTenderRows(rows);
    expect(result[2].issues.sort()).toEqual(["numbering_gap", "qty_unparsed", "unit_unknown"]);
    expect(result[1].issues).toEqual([]);
    expect(result[3]).toMatchObject({ order: 3, level: 5, parentRowId: null, issues: ["text_mismatch"] });
  });
});

describe("resetRowFromSnapshot / itemsMissingQuantity", () => {
  it("re-inserts a deleted source row at the end when no later source row remains", () => {
    const current = ROWS.slice(0, 3);
    const result = resetRowFromSnapshot({ current, snapshot: ROWS, rowId: "n" });
    expect(result?.map((entry) => entry.rowId)).toEqual(["s", "a", "b", "n"]);
    expect(resetRowFromSnapshot({ current, snapshot: ROWS, rowId: "missing" })).toBeNull();
  });

  it("lists visible items without a positive quantity", () => {
    const rows = [row("a", "item", { quantity: 0 }), row("b", "item", { quantity: null }), row("c", "item", { quantity: null, hidden: true }), row("s", "section"), row("d", "item")];
    expect(itemsMissingQuantity(rows)).toEqual(["a", "b"]);
  });
});
