/** M04/B3: deterministic classification of extracted lines into tender rows (lib/tenders/classify.ts). */
import { describe, expect, it } from "vitest";

import { classifyLines, finalizeRows, splitTrailingUnitQuantity } from "@/lib/tenders/classify";
import type { RawLine } from "@/lib/tenders/extract/types";

function mapped(columns: RawLine["columns"], line: number, extra: Partial<RawLine> = {}): RawLine {
  const text = Object.values(columns ?? {}).join(" ");
  return { text, cells: Object.values(columns ?? {}), columns, sourceRef: { line }, physical: false, ...extra };
}

function physical(text: string, line: number, x: number, extra: Partial<RawLine> = {}): RawLine {
  return { text, cells: [text], cellX: [x], x, physical: true, sourceRef: { page: 1, line }, ...extra };
}

function summary(lines: RawLine[], options = { hasNumberColumn: true }) {
  return classifyLines(lines, options).map((row) => [row.kind, row.number, row.level, row.description, row.unit, row.quantity, row.issues]);
}

describe("kinds from mapped columns", () => {
  it("sections, items, notes and subtotals keep order, numbering, units and quantities", () => {
    expect(
      summary([
        mapped({ number: "1", description: "TERRASSEMENTS" }, 2),
        mapped({ number: "1.1", description: "Décapage", unit: "m²", quantity: "125,50" }, 3),
        mapped({ number: "1.2", description: "Fouilles", unit: "m3", quantity: "12" }, 4),
        mapped({ description: "Sous-total 1" }, 5),
        mapped({ description: "Prestations conformes au CCTP" }, 6),
        mapped({ number: "2", description: "MAÇONNERIE" }, 7),
        mapped({ number: "2.1", description: "Regard", unit: "U", quantity: "3" }, 8),
        mapped({ description: "TOTAL GÉNÉRAL HT" }, 9),
        mapped({ description: "Report page précédente" }, 10),
      ])
    ).toEqual([
      ["section", "1", 0, "TERRASSEMENTS", null, null, []],
      ["item", "1.1", 1, "Décapage", "m²", 125.5, []],
      ["item", "1.2", 1, "Fouilles", "m3", 12, []],
      ["subtotal", null, 1, "Sous-total 1", null, null, []],
      ["note", null, 1, "Prestations conformes au CCTP", null, null, []],
      ["section", "2", 0, "MAÇONNERIE", null, null, []],
      ["item", "2.1", 1, "Regard", "U", 3, []],
      ["subtotal", null, 1, "TOTAL GÉNÉRAL HT", null, null, []],
      ["subtotal", null, 1, "Report page précédente", null, null, []],
    ]);
  });

  it("uses the raw numeric cell value of spreadsheets before the formatted text", () => {
    const rows = classifyLines([mapped({ number: "1", description: "Béton", unit: "m3", quantity: "12,35" }, 2, { quantityValue: 12.3456 })], { hasNumberColumn: true });
    expect(rows[0].quantity).toBe(12.346);
  });

  it("flags unknown units, unreadable quantities and items without a unit", () => {
    expect(
      summary([
        mapped({ number: "1", description: "Item", unit: "palette", quantity: "4" }, 1),
        mapped({ number: "2", description: "Item", unit: "m²", quantity: "beaucoup" }, 2),
        mapped({ number: "3", description: "Item", quantity: "7" }, 3),
        mapped({ number: "4", description: "Item à chiffrer", unit: "ens" }, 4),
      ]).map((row) => [row[0], row[5], row[6]])
    ).toEqual([
      ["item", 4, ["unit_unknown"]],
      ["item", null, ["qty_unparsed"]],
      ["item", 7, ["unit_unknown"]],
      ["item", null, ["qty_unparsed"]],
    ]);
  });

  it("flags numbering gaps between siblings only", () => {
    const rows = summary([
      mapped({ number: "1", description: "A" }, 1),
      mapped({ number: "1.1", description: "a", unit: "u", quantity: "1" }, 2),
      mapped({ number: "1.3", description: "b", unit: "u", quantity: "1" }, 3),
      mapped({ number: "2", description: "B" }, 4),
      mapped({ number: "2.1", description: "c", unit: "u", quantity: "1" }, 5),
      mapped({ number: "4", description: "C" }, 6),
    ]);
    expect(rows.map((row) => row[6])).toEqual([[], [], ["numbering_gap"], [], [], ["numbering_gap"]]);
  });

  it("splits a merged title cell in the number column ('LOT 01 - GROS OEUVRE')", () => {
    expect(summary([mapped({ number: "LOT 01 - GROS OEUVRE" }, 1), mapped({ number: "Clauses générales" }, 2)])).toEqual([
      ["section", "LOT 01", 0, "GROS OEUVRE", null, null, []],
      ["note", null, 1, "Clauses générales", null, null, []],
    ]);
  });

  it("reads numbering from the description only when the source has no number column", () => {
    const lines = [mapped({ description: "2 couches de peinture", unit: "m²", quantity: "10" }, 1)];
    expect(summary(lines, { hasNumberColumn: true })[0].slice(0, 4)).toEqual(["item", null, 0, "2 couches de peinture"]);
    expect(summary(lines, { hasNumberColumn: false })[0].slice(0, 4)).toEqual(["item", "2", 0, "couches de peinture"]);
  });

  it("flags low OCR confidence below 0.75 and keeps the confidence", () => {
    const rows = classifyLines([physical("1.1 Enduit m² 12", 1, 50, { ocrConfidence: 0.6 }), physical("1.2 Enduit m² 13", 2, 50, { ocrConfidence: 0.9 })]);
    expect(rows.map((row) => [row.confidence, row.issues])).toEqual([
      [0.6, ["low_ocr_confidence"]],
      [0.9, []],
    ]);
  });
});

describe("text-only lines (PDF / OCR without a header)", () => {
  it.each([
    ["Décapage de la terre végétale m² 125,50", { description: "Décapage de la terre végétale", unit: "m²", quantityText: "125,50" }],
    ["Décapage m² 1 234,50 18,40 22 714,80", { description: "Décapage", unit: "m²", quantityText: "1 234,50", unitPrice: 18.4 }],
    ["Regard 40x40 U 3 250,00 750,00", { description: "Regard 40x40", unit: "U", quantityText: "3", unitPrice: 250 }],
    // v3 C11: currency marks between the amounts are skipped.
    ["Membrane EPDM m² 320 38,00 € 12 160,00 €", { description: "Membrane EPDM", unit: "m²", quantityText: "320", unitPrice: 38 }],
    ["Installation de chantier ens 1", { description: "Installation de chantier", unit: "ens", quantityText: "1" }],
  ])("%j → trailing unit and quantity", (text, expected) => {
    expect(splitTrailingUnitQuantity(text)).toEqual(expected);
  });

  it.each([["Câble 2,5 mm² posé"], ["Total 12"], ["m² 12"], ["Fourniture et pose"]])("%j has no trailing unit + quantity", (text) => {
    expect(splitTrailingUnitQuantity(text)).toBeNull();
  });

  it("flags a thousands grouping that no total confirms ('1 234 5,00' style) as ambiguous", () => {
    expect(splitTrailingUnitQuantity("Enduit m² 1 234,50 18,40")).toEqual({ description: "Enduit", unit: "m²", quantityText: "1 234,50", ambiguous: true });
    const rows = classifyLines([physical("1.1 Enduit m² 1 234,50 18,40", 1, 40)], { hasNumberColumn: false });
    expect(rows[0]).toMatchObject({ kind: "item", quantity: 1234.5, issues: ["qty_unparsed"] });
  });

  it("uses quantity × unit price = total to read thousands groups", () => {
    expect(splitTrailingUnitQuantity("Enduit m² 1 234,50 18,40 22 714,80")).toEqual({ description: "Enduit", unit: "m²", quantityText: "1 234,50", unitPrice: 18.4 });
    expect(splitTrailingUnitQuantity("Regard U 3 250,00 750,00")).toEqual({ description: "Regard", unit: "U", quantityText: "3", unitPrice: 250 });
    expect(splitTrailingUnitQuantity("Bloc u 1 1 250 1 250")).toEqual({ description: "Bloc", unit: "u", quantityText: "1", unitPrice: 1250 });
  });

  it("classifies numbered text lines", () => {
    expect(summary([physical("1 TERRASSEMENTS", 1, 40), physical("1.1 Décapage m² 125,50", 2, 40)], { hasNumberColumn: false })).toEqual([
      ["section", "1", 0, "TERRASSEMENTS", null, null, []],
      ["item", "1.1", 1, "Décapage", "m²", 125.5, []],
    ]);
  });
});

describe("wrapped continuation lines", () => {
  const numbered = (number: string, description: string, line: number, tail = "") => ({
    text: `${number} ${description}${tail}`,
    cells: [number, `${description}${tail}`],
    cellX: [40, 80],
    x: 40,
    physical: true,
    sourceRef: { page: 1, line, bbox: [40, line * 12, 400, 10] },
  });

  it("appends a wrapped description line to the previous row and takes the quantity of its last line", () => {
    const rows = classifyLines(
      [
        numbered("1.1", "Fourniture et pose de bordures", 1),
        physical("béton préfabriquées type T2", 2, 80),
        physical("posées sur lit de mortier ml 42", 3, 80),
        numbered("1.2", "Caniveau", 4, " ml 10"),
      ],
      { hasNumberColumn: false }
    );
    expect(rows.map((row) => [row.kind, row.number, row.description, row.unit, row.quantity, row.sourceLineIndexes])).toEqual([
      ["item", "1.1", "Fourniture et pose de bordures béton préfabriquées type T2 posées sur lit de mortier", "ml", 42, [0, 1, 2]],
      ["item", "1.2", "Caniveau", "ml", 10, [3]],
    ]);
    expect(rows[0].sourceRef).toEqual({ page: 1, line: 1, bbox: [40, 12, 400, 10] });
  });

  it("does not merge after a row that already has its quantity, at another x, on a later page or after a gap", () => {
    const rows = classifyLines(
      [
        numbered("1.1", "Item", 1, " u 2"),
        physical("Note after a complete item", 2, 80),
        numbered("1.2", "Title without quantity", 3),
        physical("indented differently", 4, 140),
        numbered("1.3", "Another", 6),
        physical("not the next line", 8, 80),
      ],
      { hasNumberColumn: false }
    );
    expect(rows.map((row) => row.kind)).toEqual(["item", "note", "item", "note", "item", "note"]);
    // Client report 24 Dec 2026 P1-02: a numbered position beside articles is an article; its missing quantity is said.
  });

  it("never merges logical rows (spreadsheets, CSV, Word tables)", () => {
    const rows = classifyLines([mapped({ number: "2", description: "MAÇONNERIE" }, 1), mapped({ description: "Prestations conformes au CCTP" }, 2)], { hasNumberColumn: true });
    expect(rows.map((row) => row.kind)).toEqual(["section", "note"]);
  });

  it("never merges a subtotal line", () => {
    const rows = classifyLines([numbered("1", "Lot", 1), physical("Sous-total lot 1", 2, 80)], { hasNumberColumn: false });
    expect(rows.map((row) => row.kind)).toEqual(["section", "subtotal"]);
  });
});

describe("finalizeRows", () => {
  it("assigns ids, original order and parents from levels", () => {
    let next = 0;
    const rows = finalizeRows(
      classifyLines(
        [
          mapped({ number: "1", description: "A" }, 1),
          mapped({ number: "1.1", description: "A1" }, 2),
          mapped({ number: "1.1.1", description: "x", unit: "u", quantity: "1" }, 3),
          mapped({ number: "1.2", description: "y", unit: "u", quantity: "2" }, 4),
          mapped({ number: "2", description: "B" }, 5),
          mapped({ description: "note" }, 6),
        ],
        { hasNumberColumn: true }
      ),
      () => `id${(next += 1)}`
    );
    expect(rows.map((row) => [row.rowId, row.order, row.originalOrder, row.parentRowId])).toEqual([
      ["id1", 0, 0, null],
      ["id2", 1, 1, "id1"],
      ["id3", 2, 2, "id2"],
      ["id4", 3, 3, "id1"],
      ["id5", 4, 4, null],
      ["id6", 5, 5, "id5"],
    ]);
    expect(rows[2]).toMatchObject({ quantity: 1, unitNormalized: "u", hidden: false, editedByUser: false, unitPriceExcludingTax: null, vatRate: null });
    expect(rows[0].quantity).toBeNull();
  });
});
