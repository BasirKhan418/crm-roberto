/** M04/B3: extraction engines (header detection, CSV, grids, PDF/OCR layout, DOCX HTML, XLSX). */
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import { decodeText, detectSeparator, extractCsv, parseCsv } from "@/lib/tenders/extract/csv";
import { decodeEntities, htmlBlocks } from "@/lib/tenders/extract/docx";
import { gridToLines } from "@/lib/tenders/extract/grid";
import { detectHeaderRow, headerRole } from "@/lib/tenders/extract/header";
import { groupLines, layoutPages, type PositionedItem } from "@/lib/tenders/extract/layout";
import { normalizeSpaces } from "@/lib/tenders/extract/types";
import { extractXlsx } from "@/lib/tenders/extract/xlsx";

describe("header detection (6 real header variants)", () => {
  it.each([
    [["N°", "Désignation des ouvrages", "U", "Qté", "PU HT", "Montant HT"], { number: 0, description: 1, unit: 2, quantity: 3, unitPrice: 4, total: 5 }],
    [["Réf.", "Libellé", "Unité", "Quantité", "Prix unitaire", "Total"], { number: 0, description: 1, unit: 2, quantity: 3, unitPrice: 4, total: 5 }],
    [["Repère", "Description", "Unit", "Qty", "Rate", "Amount"], { number: 0, description: 1, unit: 2, quantity: 3, unitPrice: 4, total: 5 }],
    [["Art.", "Ouvrage", "U.", "Quantités", "P.U.", "Prix total"], { number: 0, description: 1, unit: 2, quantity: 3, unitPrice: 4, total: 5 }],
    [["Item", "Description", "Quantity", "Unit"], { number: 0, description: 1, quantity: 2, unit: 3 }],
    [["", "Code", "DESIGNATION", "", "QTE", "UNITE"], { number: 1, description: 2, quantity: 4, unit: 5 }],
  ])("%j", (cells, expected) => {
    expect(detectHeaderRow(cells)).toEqual(expected);
  });

  it("refuses rows that are not headers", () => {
    expect(detectHeaderRow(["1.1", "Décapage de la terre végétale", "m²", "125,50"])).toBeNull();
    expect(detectHeaderRow(["N°", "Qté", "U"])).toBeNull();
    expect(detectHeaderRow(["Désignation", "Total"])).toBeNull();
    expect(headerRole("")).toBeNull();
    expect(headerRole("Observations")).toBeNull();
  });
});

describe("CSV", () => {
  it("detects ; , and tab separators outside quotes", () => {
    expect(detectSeparator("a;b;c\n1;2;3")).toBe(";");
    expect(detectSeparator('a,b,c\n"x;y",2,3')).toBe(",");
    expect(detectSeparator("a\tb\tc")).toBe("\t");
    expect(detectSeparator("single")).toBe(";");
  });

  it("parses quotes, escaped quotes, line breaks in quotes and CRLF with the starting line of each row", () => {
    expect(parseCsv('N°;Désignation\r\n1;"Mur ""porteur""; R+1"\r\n2;"Ligne 1\nLigne 2"\n3;x', ";")).toEqual([
      { line: 1, cells: ["N°", "Désignation"] },
      { line: 2, cells: ["1", 'Mur "porteur"; R+1'] },
      { line: 3, cells: ["2", "Ligne 1\nLigne 2"] },
      { line: 5, cells: ["3", "x"] },
    ]);
  });

  it("decodes UTF-8 with BOM and falls back to latin1", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x43, 0x61, 0x66, 0xc3, 0xa9]))).toBe("Café");
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
  });

  it("extracts mapped lines in order without the header row", () => {
    const result = extractCsv(Buffer.from("Désignation,Qté,U\nGros oeuvre,,\nMur,\"12,5\",m²\n", "utf8"));
    expect(result.headerDetected).toBe(true);
    expect(result.lines.map((line) => [line.columns, line.sourceRef.line])).toEqual([
      [{ description: "Gros oeuvre" }, 2],
      [{ description: "Mur", quantity: "12,5", unit: "m²" }, 3],
    ]);
  });
});

describe("gridToLines", () => {
  const row = (texts: string[], line: number) => ({ cells: texts.map((text) => ({ text })), sourceRef: { line } });

  it("keeps rows before the header as plain lines, skips empty rows and repeated headers", () => {
    const result = gridToLines([
      row(["DPGF Lot 02", "", ""], 1),
      row(["", "", ""], 2),
      row(["N°", "Désignation", "Qté"], 3),
      row(["1", "Mur", "4"], 4),
      row(["N°", "Désignation", "Qté"], 5),
      row(["2", "Dalle", "5"], 6),
    ]);
    expect(result.header?.rowIndex).toBe(2);
    expect(result.lines.map((line) => [line.text, line.columns ?? null])).toEqual([
      ["DPGF Lot 02", null],
      ["1 Mur 4", { number: "1", description: "Mur", quantity: "4" }],
      ["2 Dalle 5", { number: "2", description: "Dalle", quantity: "5" }],
    ]);
  });

  it("joins text of unmapped columns to the description and keeps rows as they are without a header", () => {
    const withHeader = gridToLines([row(["Désignation", "Remarque", "Qté", "U"], 1), row(["Mur", "voir plan", "4", "m²"], 2)]);
    expect(withHeader.lines[0].columns).toEqual({ description: "Mur voir plan", quantity: "4", unit: "m²" });
    const without = gridToLines([row(["1", "Mur", "m²", "4"], 1)]);
    expect(without.header).toBeNull();
    expect(without.lines[0]).toMatchObject({ text: "1 Mur m² 4", cells: ["1", "Mur", "m²", "4"], physical: false });
  });

  it("normalises whitespace only", () => {
    expect(normalizeSpaces("  Mur  porteur\n R+1 ")).toBe("Mur porteur R+1");
  });
});

describe("layout (PDF text items / OCR words)", () => {
  const item = (text: string, x: number, y: number, width = text.length * 5, height = 10): PositionedItem => ({ text, x, y, width, height });

  it("groups items into lines (2 units tolerance) and segments by column gaps", () => {
    const lines = groupLines({ page: 1, items: [item("1.1", 40, 100), item("Décapage", 80, 101), item("terre", 125, 100.5), item("m²", 400, 100), item("125,50", 450, 99.5), item("1.2", 40, 115)] });
    expect(lines.map((line) => [line.text, line.segments.map((segment) => segment.text)])).toEqual([
      ["1.1 Décapage terre m² 125,50", ["1.1", "Décapage terre", "m²", "125,50"]],
      ["1.2", ["1.2"]],
    ]);
  });

  it("maps segments to the header's columns, removes repeated page headers/footers and keeps page order", () => {
    const page = (number: number, rows: PositionedItem[]) => ({
      page: number,
      items: [item("ENTREPRISE X - DPGF", 40, 20), item("N°", 40, 60), item("Désignation", 80, 60), item("U", 400, 60), item("Qté", 450, 60), ...rows, item(`Page ${number} / 2`, 260, 800)],
    });
    const result = layoutPages([
      page(1, [item("1", 40, 80), item("TERRASSEMENTS", 80, 80), item("1.1", 40, 95), item("Décapage", 80, 95), item("m²", 400, 95), item("1 234,50", 440, 95)]),
      page(2, [item("1.2", 40, 80), item("Fouilles", 80, 80), item("m3", 400, 80), item("12", 455, 80)]),
    ]);
    expect(result.headerDetected).toBe(true);
    expect(result.removedHeaders).toEqual(["ENTREPRISE X - DPGF", "Page 1 / 2"]);
    expect(result.lines.map((line) => [line.sourceRef.page, line.columns])).toEqual([
      [1, { number: "1", description: "TERRASSEMENTS" }],
      [1, { number: "1.1", description: "Décapage", unit: "m²", quantity: "1 234,50" }],
      [2, { number: "1.2", description: "Fouilles", unit: "m3", quantity: "12" }],
    ]);
    expect(result.lines[1].sourceRef.bbox).toEqual([40, 95, 440, 10]);
    expect(result.lines[1].x).toBe(80);
  });

  it("keeps everything of a single page (no repetition test) and averages OCR confidences per line", () => {
    const result = layoutPages([{ page: 1, items: [{ ...item("Mur", 40, 10), confidence: 0.9 }, { ...item("porteur", 62, 10), confidence: 0.7 }] }]);
    expect(result.removedHeaders).toEqual([]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].ocrConfidence).toBeCloseTo(0.8);
    expect(result.lines[0].columns).toBeUndefined();
  });
});

describe("DOCX HTML (mammoth output)", () => {
  it("returns paragraphs and tables in document order", () => {
    const html =
      "<h1>Bordereau des prix</h1><p>Lot 03 &amp; menuiseries</p><table><tr><td><p>N°</p></td><td><p>Désignation</p></td><td><p>U</p></td><td><p>Qté</p></td></tr>" +
      "<tr><td><p>3.1</p></td><td><p>Porte <strong>isoplane</strong></p><p>83 cm</p></td><td><p>U</p></td><td><p>4</p></td></tr></table><p>Fin du bordereau</p>";
    expect(htmlBlocks(html)).toEqual([
      { kind: "text", text: "Bordereau des prix" },
      { kind: "text", text: "Lot 03 & menuiseries" },
      { kind: "table", rows: [["N°", "Désignation", "U", "Qté"], ["3.1", "Porte isoplane 83 cm", "U", "4"]] },
      { kind: "text", text: "Fin du bordereau" },
    ]);
  });

  it("decodes entities", () => {
    expect(decodeEntities("&lt;b&gt; &#233;t&#xE9; &quot;x&quot; &nbsp;&unknown;")).toBe('<b> été "x"  &unknown;');
  });
});

describe("XLSX", () => {
  it("reads every sheet in order with sheet/cell references, raw numbers and the column map", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["DPGF - Lot 01"],
        [],
        ["N°", "Désignation", "U", "Qté", "PU", "Total"],
        ["1", "GROS OEUVRE"],
        ["1.1", "Béton", "m3", 12.3456, 100, 1234.56],
      ]),
      "Lot 01"
    );
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Réf", "Libellé", "Unité", "Quantité"], ["2.1", "Enduit", "m²", "1 250,5"]]), "Lot 02");
    const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const result = extractXlsx(bytes);
    expect(result.headerDetected).toBe(true);
    expect(result.columnMap).toEqual({
      // Header line and last used column: the priced Excel adds missing price columns after them (22 Dec 2026).
      "Lot 01": { number: "A", description: "B", unit: "C", quantity: "D", unitPrice: "E", total: "F", headerLine: 3, lastColumn: "F" },
      "Lot 02": { number: "A", description: "B", unit: "C", quantity: "D", headerLine: 1, lastColumn: "D" },
    });
    expect(result.lines.map((line) => [line.sourceRef.sheet, line.sourceRef.cell, line.columns?.description ?? line.text, line.quantityValue ?? null])).toEqual([
      ["Lot 01", "A1", "DPGF - Lot 01", null],
      ["Lot 01", "B4", "GROS OEUVRE", null],
      ["Lot 01", "B5", "Béton", 12.3456],
      ["Lot 02", "B2", "Enduit", null],
    ]);
  });
});
