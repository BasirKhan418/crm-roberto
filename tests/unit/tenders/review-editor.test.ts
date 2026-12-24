/**
 * M04/F2: pure operations of the tender review editor (split, merge, remove/hide, move, kind, payload, history,
 * number inputs typed the French or English way).
 */
import { describe, expect, it } from "vitest";

import {
  autoNumbers,
  importedTotals,
  isVerifiedComplete,
  rowTotalCents,
  uncheckedRowIds,
  canMergeWithNext,
  createHistory,
  editorCounts,
  formatCentsInput,
  formatDecimalInput,
  HISTORY_LIMIT,
  mergeServerRows,
  mergeWithNext,
  missingQuantityRowIds,
  moveRow,
  moveRowTo,
  parseEuroInputToCents,
  parseQuantityInput,
  parseVatInput,
  pushHistory,
  redo,
  removeRow,
  rowIdOfFieldPath,
  setRowKind,
  splitPoint,
  splitRow,
  toRowEdits,
  undo,
  updateRow,
  type EditorRow,
} from "@/lib/tenders/review-editor";

function row(rowId: string, patch: Partial<EditorRow> = {}): EditorRow {
  return {
    rowId,
    kind: "item",
    number: null,
    level: 1,
    parentRowId: null,
    description: `Line ${rowId}`,
    unit: "m2",
    quantity: 1,
    unitPriceExcludingTax: null,
    vatRate: null,
    sourceRef: { line: 1 },
    confidence: 1,
    issues: [],
    editedByUser: false,
    hidden: false,
    ...patch,
  };
}

const ids = (rows: readonly EditorRow[]) => rows.map((value) => value.rowId);
const NONE = new Set<string>();

describe("payload", () => {
  it("non-item rows never carry quantity or prices; blank number/unit become null", () => {
    const rows = [row("a", { kind: "section", quantity: 3, unitPriceExcludingTax: 100, vatRate: 17, number: " 1 " }), row("b", { unit: "  ", unitPriceExcludingTax: 1250, vatRate: 17 })];
    expect(toRowEdits(rows)).toEqual([
      { rowId: "a", kind: "section", number: "1", description: "Line a", unit: "m2", quantity: null, unitPriceExcludingTax: null, vatRate: null, hidden: false, verified: false, option: false },
      { rowId: "b", kind: "item", number: null, description: "Line b", unit: null, quantity: 1, unitPriceExcludingTax: 1250, vatRate: 17, hidden: false, verified: false, option: false },
    ]);
  });

  it("missing quantities and counters ignore hidden rows", () => {
    const rows = [row("s", { kind: "section", quantity: null }), row("a", { quantity: null, issues: ["qty_unparsed"] }), row("b", { quantity: 0 }), row("c"), row("h", { quantity: null, hidden: true })];
    expect(missingQuantityRowIds(rows)).toEqual(["a", "b"]);
    expect(editorCounts(rows)).toEqual({ items: 3, sections: 1, issues: 1, hidden: 1, deleted: 0 });
  });

  it("v3 I24: checked rows no longer count as to check; v3 I15: totals and automatic numbers", () => {
    const rows = [
      row("s", { kind: "section", number: "1.", quantity: null }),
      row("a", { quantity: 2, unitPriceExcludingTax: 1000, vatRate: 17, issues: ["unit_unknown"], verified: true }),
      row("b", { quantity: 3, unitPriceExcludingTax: null, vatRate: null, issues: ["unit_unknown"] }),
      row("h", { quantity: 1, unitPriceExcludingTax: 999, hidden: true }),
    ];
    expect(editorCounts(rows).issues).toBe(1);
    expect(uncheckedRowIds(rows)).toEqual(["b"]);
    expect(importedTotals(rows)).toEqual({ totalCents: 2000, unpriced: 1, withoutVat: 1, options: 0, optionsCents: 0 });
    expect(rowTotalCents(rows[1])).toBe(2000);
    expect([...autoNumbers(rows)]).toEqual([["a", "1.1"], ["b", "1.2"]]);
  });
});

describe("client report 16 Dec 2026: options and checked lines without quantity", () => {
  it("B3: an option is outside the total and needs no quantity", () => {
    const rows = [
      row("a", { quantity: 2, unitPriceExcludingTax: 1000, vatRate: 17 }),
      row("o", { quantity: 1, unitPriceExcludingTax: 5000, vatRate: 17, option: true }),
      row("v", { quantity: null, unitPriceExcludingTax: -1200, vatRate: 17, option: true }),
    ];
    expect(importedTotals(rows)).toMatchObject({ totalCents: 2000, options: 2, optionsCents: 5000 - 1200 });
    expect(missingQuantityRowIds(rows)).toEqual([]);
  });

  it("I9: an article without a quantity stays to check even when ticked", () => {
    const rows = [row("a", { quantity: null, verified: true }), row("b", { quantity: 1, verified: true })];
    expect(isVerifiedComplete(rows[0])).toBe(false);
    expect(isVerifiedComplete(rows[1])).toBe(true);
    expect(uncheckedRowIds(rows)).toEqual(["a"]);
  });
});

describe("edit, kind", () => {
  it("updates one row only", () => {
    const rows = [row("a"), row("b")];
    const next = updateRow(rows, "b", { quantity: 12.5 });
    expect(next[1].quantity).toBe(12.5);
    expect(next[0]).toBe(rows[0]);
  });

  it("a row that stops being an item loses its quantity and prices; becoming an item keeps the text", () => {
    const rows = [row("a", { unitPriceExcludingTax: 500, vatRate: 17 })];
    expect(setRowKind(rows, "a", "section")[0]).toMatchObject({ kind: "section", quantity: null, unitPriceExcludingTax: null, vatRate: null });
    expect(setRowKind(setRowKind(rows, "a", "note"), "a", "item")[0]).toMatchObject({ kind: "item", description: "Line a", quantity: null });
    expect(setRowKind(rows, "a", "item")[0]).toBe(rows[0]);
  });
});

describe("split", () => {
  it("splits at the caret when both parts keep text, else at the whitespace closest to the middle", () => {
    expect(splitPoint("Béton de propreté dosé à 150 kg", 9)).toBe(9);
    expect(splitPoint("aaa bbb ccc ddd", 0)).toBe(7);
    expect(splitPoint("aaa bbb ccc ddd", null)).toBe(7);
    expect(splitPoint("Unmot")).toBeNull();
    expect(splitPoint("ab", 1)).toBe(1);
  });

  it("keeps the first part on the row and adds a note after it with the origin's source location", () => {
    const rows = [row("a", { description: "Fouilles en rigole y compris évacuation", quantity: 18, sourceRef: { page: 2, bbox: [1, 2, 3, 4] } }), row("b")];
    const next = splitRow(rows, "a", 18, "new")!;
    expect(ids(next)).toEqual(["a", "new", "b"]);
    expect(next[0]).toMatchObject({ description: "Fouilles en rigole", quantity: 18 });
    expect(next[1]).toMatchObject({ kind: "note", description: "y compris évacuation", quantity: null, editedByUser: true, sourceRef: { page: 2, bbox: [1, 2, 3, 4] } });
    expect(splitRow(rows, "a", 0, "x")).toBeNull();
    expect(splitRow(rows, "missing", 3, "x")).toBeNull();
  });
});

describe("merge, remove", () => {
  it("joins with the next visible row; an absorbed source row is hidden, a row of this session removed", () => {
    const rows = [row("a", { kind: "note", quantity: null, unit: null, description: "Fouilles" }), row("h", { hidden: true }), row("b", { description: "en rigole", quantity: 18, unit: "m3" })];
    const hidden = mergeWithNext(rows, "a", NONE)!;
    expect(ids(hidden)).toEqual(["a", "h", "b"]);
    expect(hidden[0]).toMatchObject({ kind: "item", description: "Fouilles en rigole", quantity: 18, unit: "m3" });
    expect(hidden[2].hidden).toBe(true);
    const removed = mergeWithNext(rows, "a", new Set(["b"]))!;
    expect(ids(removed)).toEqual(["a", "h"]);
  });

  it("keeps the first row's quantity when it has one", () => {
    const merged = mergeWithNext([row("a", { quantity: 2, unit: "u" }), row("b", { quantity: 5, unit: "m2" })], "a", NONE)!;
    expect(merged[0]).toMatchObject({ quantity: 2, unit: "u", description: "Line a Line b" });
  });

  it("cannot merge the last visible row or a hidden row", () => {
    const rows = [row("a"), row("b"), row("c", { hidden: true })];
    expect(canMergeWithNext(rows, "a")).toBe(true);
    expect(canMergeWithNext(rows, "b")).toBe(false);
    expect(mergeWithNext(rows, "b", NONE)).toBeNull();
    expect(mergeWithNext(rows, "c", NONE)).toBeNull();
    expect(mergeWithNext(rows, "zzz", NONE)).toBeNull();
  });

  it("remove hides a stored row and deletes a row of this session (M04-D30)", () => {
    const rows = [row("a"), row("new")];
    expect(removeRow(rows, "a", new Set(["new"]))[0].hidden).toBe(true);
    expect(ids(removeRow(rows, "new", new Set(["new"])))).toEqual(["a"]);
  });
});

describe("move", () => {
  it("moves up/down and to a position, clamped", () => {
    const rows = [row("a"), row("b"), row("c")];
    expect(ids(moveRow(rows, "c", -1))).toEqual(["a", "c", "b"]);
    expect(ids(moveRow(rows, "a", -1))).toEqual(["a", "b", "c"]);
    expect(ids(moveRow(rows, "a", 1))).toEqual(["b", "a", "c"]);
    expect(ids(moveRowTo(rows, 0, 9))).toEqual(["b", "c", "a"]);
    expect(ids(moveRowTo(rows, 5, 0))).toEqual(["a", "b", "c"]);
    expect(ids(moveRow(rows, "missing", 1))).toEqual(["a", "b", "c"]);
  });
});

describe("server merge after a save", () => {
  it("keeps local typing, takes the server's computed fields", () => {
    const local = [row("a", { description: "typed meanwhile", level: 0 }), row("new")];
    const server = [row("a", { description: "old", level: 2, parentRowId: "s", issues: ["numbering_gap"], editedByUser: true, confidence: 1 })];
    const merged = mergeServerRows(local, server);
    expect(merged[0]).toMatchObject({ description: "typed meanwhile", level: 2, parentRowId: "s", issues: ["numbering_gap"], editedByUser: true });
    expect(merged[1]).toBe(local[1]);
  });
});

describe("number inputs", () => {
  it.each([
    ["12,5", 12.5],
    ["12.5", 12.5],
    ["1 234,567", 1234.567],
    ["1 234,5", 1234.5],
    ["0", 0],
    ["", null],
    ["1,2345", undefined],
    ["-3", undefined],
    ["abc", undefined],
    ["1,2,3", undefined],
  ])("quantity %s → %s", (text, expected) => {
    expect(parseQuantityInput(text)).toBe(expected);
  });

  it("prices are typed in euros and kept in cents; VAT 0–100", () => {
    expect(parseEuroInputToCents("18,40")).toBe(1840);
    expect(parseEuroInputToCents("0.1")).toBe(10);
    expect(parseEuroInputToCents("1,005")).toBeUndefined();
    expect(parseEuroInputToCents("")).toBeNull();
    expect(parseVatInput("17")).toBe(17);
    expect(parseVatInput("100,5")).toBeUndefined();
    expect(parseVatInput("")).toBeNull();
    expect(parseVatInput("x")).toBeUndefined();
  });

  it("formats for the input in the user's locale", () => {
    expect(formatDecimalInput(12.5, "fr", 3)).toBe("12,5");
    expect(formatDecimalInput(0.333, "en", 3)).toBe("0.333");
    expect(formatDecimalInput(null, "en", 3)).toBe("");
    expect(formatCentsInput(1840, "fr")).toBe("18,40");
    expect(formatCentsInput(5, "en")).toBe("0.05");
    expect(formatCentsInput(null, "en")).toBe("");
  });
});

describe("undo / redo", () => {
  it("groups consecutive typing in one field, undoes and redoes whole steps", () => {
    const start = [row("a")];
    let history = createHistory(start);
    history = pushHistory(history, updateRow(history.present, "a", { description: "L" }), "a:description");
    history = pushHistory(history, updateRow(history.present, "a", { description: "Li" }), "a:description");
    history = pushHistory(history, moveRow(history.present, "a", 1), null);
    expect(history.past).toHaveLength(2);
    history = undo(history);
    expect(history.present[0].description).toBe("Li");
    history = undo(history);
    expect(history.present).toBe(start);
    expect(undo(history)).toBe(history);
    history = redo(history);
    expect(history.present[0].description).toBe("Li");
    history = pushHistory(history, updateRow(history.present, "a", { quantity: 3 }), null);
    expect(history.future).toEqual([]);
    expect(redo(history)).toBe(history);
    expect(pushHistory(history, history.present)).toBe(history);
  });

  it("keeps at most HISTORY_LIMIT steps", () => {
    let history = createHistory([row("a")]);
    for (let step = 0; step < HISTORY_LIMIT + 20; step += 1) history = pushHistory(history, updateRow(history.present, "a", { quantity: step + 2 }), null);
    expect(history.past).toHaveLength(HISTORY_LIMIT);
  });
});

it("maps a 400 field path to the rowId that was sent at that index", () => {
  const sent = [{ rowId: "a" }, { rowId: "b" }];
  expect(rowIdOfFieldPath(sent, "rows.1.quantity")).toBe("b");
  expect(rowIdOfFieldPath(sent, "rows.9.quantity")).toBeNull();
  expect(rowIdOfFieldPath(sent, "baseUpdatedAt")).toBeNull();
});
