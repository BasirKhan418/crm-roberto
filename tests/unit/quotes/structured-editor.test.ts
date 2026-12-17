import { describe, expect, it } from "vitest";

import { computeQuoteTotals, isStructuredLineList } from "@/lib/quote-calculations";
import {
  LINE_GRID,
  lineGridClass,
  adjacentPriceIndex,
  applyCatalogueMatches,
  catalogueMatchKey,
  editorSubtotals,
  hasPriceCell,
  lineCellClass,
  lineCellSpan,
  lineLevels,
  matchCatalogueLines,
  newNoteLine,
  newSectionLine,
  sectionNumberPatch,
  structureFieldsOf,
  type EditorLine,
} from "@/lib/quotes/structured-editor";

function item(name: string, quantity: number, unitCents: number, extra: Partial<EditorLine> = {}): EditorLine {
  return { kind: "item", productId: null, name, quantity, baseUnitPriceExcludingTax: unitCents, unitPriceExcludingTax: unitCents, discountPercentage: 0, vatRate: 17, ...extra };
}

function section(number: string, level: number, name = `Section ${number}`): EditorLine {
  return { ...newSectionLine(), number, level, name };
}

describe("quote editor layout (M04-D32, test report C6/C7)", () => {
  it("fits each line in two levels of 12 columns, with or without the N° column", () => {
    // Client report 17 Dec 2026 (R3): two levels of 12 columns from md, one row (a track per cell) from xl.
    expect(LINE_GRID).toBe("md:grid-cols-12");
    for (const structured of [true, false]) {
      const [first, second] = lineLevels(structured);
      expect(first.reduce((sum, cell) => sum + lineCellSpan(cell, structured), 0)).toBe(12);
      expect(second.reduce((sum, cell) => sum + lineCellSpan(cell, structured), 0)).toBe(12);
      expect(first).toContain("unit");
      expect(second).toContain("totalInclTax");
      for (const cell of [...first, ...second]) expect(lineCellClass(cell, structured)).toMatch(/^md:col-span-\d+ xl:col-span-1$/);
      const tracks = /xl:grid-cols-\[(.+)\]/.exec(lineGridClass(structured))?.[1].split("_") ?? [];
      expect(lineGridClass(structured).startsWith(`${LINE_GRID} `)).toBe(true);
      expect(tracks).toHaveLength(first.length + second.length);
      expect(tracks.filter((track) => track.includes("1fr"))).toHaveLength(1);
    }
    expect(lineLevels(true)[0][0]).toBe("number");
    expect(lineLevels(false)[0]).not.toContain("number");
  });

  it("treats a legacy quote returned by the API (kind item, no number, no unit) as unstructured", () => {
    const apiLines = [item("Pose", 2, 15000), item("Dépose", 1, 4000)].map((line) => ({ ...line, ...structureFieldsOf({ kind: "item", number: null, level: 0, unit: null, sourceRowId: null }) }));
    expect(isStructuredLineList(apiLines)).toBe(false);
  });

  it("becomes structured as soon as a section, a number or a unit exists", () => {
    expect(isStructuredLineList([item("a", 1, 1), newSectionLine()])).toBe(true);
    expect(isStructuredLineList([item("a", 1, 1, { unit: "m2" })])).toBe(true);
    expect(isStructuredLineList([item("a", 1, 1, { number: "1.1" })])).toBe(true);
  });
});

describe("structureFieldsOf", () => {
  it("normalises kind, blanks and level bounds", () => {
    expect(structureFieldsOf({})).toEqual({ kind: "item", number: null, level: 0, unit: null, sourceRowId: null });
    expect(structureFieldsOf({ kind: "section", number: " ", level: 9, unit: "", sourceRowId: "" })).toEqual({ kind: "section", number: null, level: 6, unit: null, sourceRowId: null });
    expect(structureFieldsOf({ kind: "bogus", number: "2.1", level: 1.7, unit: "m²", sourceRowId: "r1" })).toEqual({ kind: "item", number: "2.1", level: 1, unit: "m²", sourceRowId: "r1" });
  });
});

describe("new rows", () => {
  it.each([
    ["section", newSectionLine()],
    ["note", newNoteLine()],
  ])("a new %s carries no money", (kind, line) => {
    expect(line.kind).toBe(kind);
    expect([line.quantity, line.unitPriceExcludingTax, line.baseUnitPriceExcludingTax, line.discountPercentage]).toEqual([0, 0, 0, 0]);
    expect(computeQuoteTotals([line]).totalIncludingTax).toBe(0);
  });

  it.each([
    ["2", 0],
    ["2.3", 1],
    ["2.3.1", 2],
    // Client report 17 Dec 2026 B3/B4: a lot is top level (its sub-sections "02.3" nest under it).
    ["LOT 02", 0],
    ["", 0],
  ])("section number %j sets level %i", (number, level) => {
    expect(sectionNumberPatch(number).level).toBe(level);
  });

  it("an emptied number becomes null", () => {
    expect(sectionNumberPatch("  ")).toEqual({ number: null, level: 0 });
  });
});

describe("price cells and Tab order", () => {
  const lines: Array<EditorLine & { lineType?: EditorLine["lineType"] }> = [
    section("1", 0),
    item("a", 1, 100),
    newNoteLine(),
    { ...item("free", 1, 0), lineType: "free_text" },
    section("1.1", 1),
    item("b", 1, 100),
    { ...newSectionLine(), kind: "subtotal" },
    item("c", 1, 100),
  ];

  it("only items (not free-text blocks) have a price cell", () => {
    expect(lines.map((line) => hasPriceCell(line))).toEqual([false, true, false, false, false, true, false, true]);
  });

  it("Tab skips sections, notes, subtotals and free text", () => {
    expect(adjacentPriceIndex(lines, 1, 1)).toBe(5);
    expect(adjacentPriceIndex(lines, 5, 1)).toBe(7);
    expect(adjacentPriceIndex(lines, 7, 1)).toBeNull();
    expect(adjacentPriceIndex(lines, 7, -1)).toBe(5);
    expect(adjacentPriceIndex(lines, 1, -1)).toBeNull();
    expect(adjacentPriceIndex(lines, 0, 1)).toBe(1);
  });
});

describe("editorSubtotals", () => {
  it("sums nested sections like the PDF (1 includes 1.1 and 1.1.1)", () => {
    const lines = [section("1", 0), item("a", 2, 1000), section("1.1", 1), item("b", 12.5, 1840), section("1.1.1", 2), item("c", 0.333, 300), section("2", 0), item("d", 1, 5000)];
    const amounts = editorSubtotals(lines);
    // b = 12.5 × 18.40 = 230.00; c = 0.333 × 3.00 = 1.00 (one cent rounding per line)
    expect(amounts.get(4)).toBe(100);
    expect(amounts.get(2)).toBe(23000 + 100);
    expect(amounts.get(0)).toBe(2000 + 23000 + 100);
    expect(amounts.get(6)).toBe(5000);
  });

  it("gives a stored subtotal row its parent section's amount", () => {
    const lines = [section("1", 0), item("a", 3, 1000), { ...newSectionLine(), kind: "subtotal" as const, name: "Sous-total lot 1" }, section("2", 0), item("b", 1, 99)];
    const amounts = editorSubtotals(lines);
    expect(amounts.get(0)).toBe(3000);
    expect(amounts.get(2)).toBe(3000);
    expect(amounts.get(3)).toBe(99);
  });

  it("gives no amount to a section without articles or to an orphan stored subtotal (client report 16 Dec 2026)", () => {
    const subtotalRow = { ...newSectionLine(), kind: "subtotal" as const, name: "" };
    const lines = [subtotalRow, section("1", 0), { ...newNoteLine(), name: "Conditions" }, subtotalRow, section("2", 0), section("2.1", 1), item("a", 1, 500)];
    const amounts = editorSubtotals(lines);
    expect(amounts.has(0)).toBe(false);
    expect(amounts.has(1)).toBe(false);
    expect(amounts.has(3)).toBe(false);
    expect(amounts.get(4)).toBe(500);
    expect(amounts.get(5)).toBe(500);
  });

  it("ignores items before the first section and is empty without sections", () => {
    expect(editorSubtotals([item("a", 1, 100)]).size).toBe(0);
  });
});

describe("catalogue price helper (M04-D33)", () => {
  const catalogue = [
    { _id: "c1", name: "Béton C25/30", priceExcludingTax: 12000 },
    { _id: "c2", name: "Coffrage  voile", priceExcludingTax: 3550 },
    { _id: "c3", name: "Doublon", priceExcludingTax: 100 },
    { _id: "c4", name: "doublon", priceExcludingTax: 200 },
    { _id: "c5", name: "Déjà au prix", priceExcludingTax: 500 },
  ];

  it("normalises whitespace and case but keeps accents", () => {
    expect(catalogueMatchKey("  Béton   C25/30 ")).toBe(catalogueMatchKey("béton c25/30"));
    expect(catalogueMatchKey("Beton C25/30")).not.toBe(catalogueMatchKey("Béton C25/30"));
  });

  it("matches item lines by exact description, never sections, ambiguous names or unchanged prices", () => {
    const lines = [
      section("1", 0, "Béton C25/30"),
      item("béton  c25/30", 4, 0),
      item("COFFRAGE VOILE", 2, 1000, { discountPercentage: 10, unitPriceExcludingTax: 900 }),
      item("Doublon", 1, 0),
      item("Déjà au prix", 1, 500),
      item("Beton C25/30", 1, 0),
      { ...item("Béton C25/30", 1, 0), lineType: "free_text" as const },
    ];
    const matches = matchCatalogueLines(lines, catalogue);
    expect(matches).toEqual([
      { index: 1, productId: "c1", catalogueName: "Béton C25/30", currentCents: 0, catalogueCents: 12000 },
      { index: 2, productId: "c2", catalogueName: "Coffrage  voile", currentCents: 1000, catalogueCents: 3550 },
    ]);

    const applied = applyCatalogueMatches(lines, matches);
    expect(applied[1]).toMatchObject({ productId: "c1", baseUnitPriceExcludingTax: 12000, unitPriceExcludingTax: 12000, discountPercentage: 0 });
    // The line's 10 % discount is kept on the new base price.
    expect(applied[2]).toMatchObject({ productId: "c2", baseUnitPriceExcludingTax: 3550, unitPriceExcludingTax: 3195, discountPercentage: 10 });
    expect(applied[0]).toBe(lines[0]);
    expect(applied[3]).toBe(lines[3]);
  });

  it("ignores catalogue items whose name is blank", () => {
    expect(matchCatalogueLines([item("   ", 1, 0)], [{ _id: "c9", name: "   ", priceExcludingTax: 100 }])).toEqual([]);
  });

  it("returns no match for an empty catalogue", () => {
    expect(matchCatalogueLines([item("a", 1, 0)], [])).toEqual([]);
  });
});
