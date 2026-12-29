/**
 * Client report 27 Dec 2026 (UX-23): order of the lines in the quote / invoice editor. A section moves with its lines,
 * every other line moves alone; the totals never depend on the order and a section subtotal follows its lines.
 */
import { describe, expect, it } from "vitest";

import { computeQuoteTotals } from "@/lib/quote-calculations";
import { applyOrder, dragOrder, editorSubtotals, insertAt, movedBlock, newNoteLine, newSectionLine, stepOrder, type EditorLine } from "@/lib/quotes/structured-editor";

const item = (name: string, cents: number, vatRate = 17): EditorLine => ({ productId: null, name, quantity: 1, baseUnitPriceExcludingTax: cents, unitPriceExcludingTax: cents, discountPercentage: 0, vatRate, kind: "item" });
const section = (name: string, level = 0): EditorLine => ({ ...newSectionLine(), name, level });
const note = (name: string): EditorLine => ({ ...newNoteLine(), name });

//             0             1             2             3             4                  5             6             7
const lines = [section("A"), item("a1", 100), item("a2", 200), section("B"), section("B.1", 1), item("b1", 400), section("C"), item("c1", 800, 8)];
const names = (order: number[] | null, source = lines) => (order ? applyOrder(source, order).map((line) => line.name).join(" ") : null);

describe("stepOrder (up / down buttons)", () => {
  it("moves an article by one position, also across a section title", () => {
    expect(names(stepOrder(lines, 2, -1))).toBe("A a2 a1 B B.1 b1 C c1");
    expect(names(stepOrder(lines, 2, 1))).toBe("A a1 B a2 B.1 b1 C c1");
    expect(names(stepOrder([item("x", 1), item("y", 2)], 1, -1), [item("x", 1), item("y", 2)])).toBe("y x");
  });

  it("moves a section with its lines past the section before or after it", () => {
    expect(names(stepOrder(lines, 0, 1))).toBe("B B.1 b1 A a1 a2 C c1");
    expect(names(stepOrder(lines, 6, -1))).toBe("A a1 a2 C c1 B B.1 b1");
    expect(names(stepOrder(lines, 3, -1))).toBe("B B.1 b1 A a1 a2 C c1");
  });

  it("does nothing at both ends", () => {
    expect(stepOrder(lines, 0, -1)).toBeNull();
    expect(stepOrder(lines, 7, 1)).toBeNull();
    expect(stepOrder(lines, 6, 1)).toBeNull();
    expect(stepOrder(lines, 99, 1)).toBeNull();
  });
});

describe("dragOrder (drag and drop)", () => {
  it("puts the line at the place it is dropped on", () => {
    expect(names(dragOrder(lines, 7, 1))).toBe("A c1 a1 a2 B B.1 b1 C");
    expect(names(dragOrder(lines, 1, 5))).toBe("A a2 B B.1 b1 a1 C c1");
  });

  it("takes the lines of a section along, and goes after the whole section it is dropped on", () => {
    expect(movedBlock(lines, 3)).toEqual([3, 6]);
    expect(names(dragOrder(lines, 0, 3))).toBe("B B.1 b1 A a1 a2 C c1");
    expect(names(dragOrder(lines, 6, 0))).toBe("C c1 A a1 a2 B B.1 b1");
    expect(dragOrder(lines, 0, 2)).toBeNull(); // dropped on one of its own lines
    expect(dragOrder(lines, 4, 4)).toBeNull();
  });
});

describe("amounts", () => {
  it("every move is a permutation and keeps the totals; section subtotals follow their lines", () => {
    const totals = computeQuoteTotals(lines, 3);
    for (let from = 0; from < lines.length; from += 1) {
      for (const order of [stepOrder(lines, from, 1), stepOrder(lines, from, -1), ...lines.map((_, over) => dragOrder(lines, from, over))]) {
        if (!order) continue;
        expect([...order].sort((a, b) => a - b)).toEqual(lines.map((_, index) => index));
        expect(computeQuoteTotals(applyOrder(lines, order), 3)).toEqual(totals);
      }
    }
    // A whole section moved: the same subtotal for each section, at its new place.
    const moved = applyOrder(lines, stepOrder(lines, 0, 1)!);
    const byName = (source: EditorLine[]) => Object.fromEntries([...editorSubtotals(source)].map(([index, amount]) => [source[index].name, amount]));
    expect(byName(moved)).toEqual(byName(lines));
    // An article moved to another section changes both subtotals, not the total.
    const other = applyOrder(lines, dragOrder(lines, 1, 5)!);
    expect(byName(other)).toMatchObject({ A: 200, B: 500 });
  });

  it("inserts a line between two lines", () => {
    expect(insertAt(lines, 2, note("n")).map((line) => line.name).join(" ")).toBe("A a1 n a2 B B.1 b1 C c1");
    expect(insertAt(lines, 99, note("n"))).toHaveLength(9);
    expect(computeQuoteTotals(insertAt(lines, 2, note("n")))).toEqual(computeQuoteTotals(lines));
  });
});
