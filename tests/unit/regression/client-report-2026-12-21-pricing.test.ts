/**
 * Client spec 21 Dec 2026 §2.4 / §7 (AO4): pricing on the original document.
 *  - line total = PU × qty; options / variants out of the total; PM / Inclus at 0;
 *  - page carry-overs (« À reporter » = cumulative total at the end of the page, « Report » = the previous page's);
 *  - TOTAL HT, global percentage, VAT 17 %, TTC;
 *  - PU in words (« P.u.e.t.l. »);
 *  - the priced PDF is a copy of the original with the values written in the zones; Excel / Word filled in place.
 */
import { readFileSync } from "fs";
import path from "path";

import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { readPdfTextItems } from "@/lib/tenders/extract/pdf-text";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { buildPricedFile, fillDocumentXml, pricedFileName, writeSheetCell } from "@/lib/tenders/priced-file";
import { computeTenderPricing, formatEuros, priceInWords, zoneText, type PricingRow } from "@/lib/tenders/pricing";
import type { TenderZone } from "@/lib/tenders/zones";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const FILE = "bordereau-soumission-etancheite.pdf";

function item(rowId: string, quantity: number | null, price: number | null, extra: Partial<PricingRow> = {}): PricingRow {
  return { rowId, kind: "item", quantity, unitPriceExcludingTax: price, ...extra };
}

function zone(zoneId: string, kind: TenderZone["kind"], page: number, rowId: string | null = null): TenderZone {
  return { zoneId, rowId, kind, page, bbox: [400, 100, 80, 12], userPlaced: false, fontSize: null, text: null };
}

describe("AO4 pricing maths", () => {
  const rows: PricingRow[] = [
    item("a", 120, 2450),
    item("b", 10.5, 1999),
    item("c", 3, 10000, { option: true }),
    item("d", 1, null, { mention: "pm" }),
    item("e", 2, 5000, { variant: true }),
    item("f", 4, null),
    { rowId: "s", kind: "subtotal", quantity: null, unitPriceExcludingTax: null, subtotalKind: "carry_forward" },
  ];
  const zones = [zone("za", "unit_price", 29, "a"), zone("zb", "unit_price", 30, "b"), zone("zd", "unit_price", 30, "d"), zone("zf", "unit_price", 31, "f")];

  it("computes line totals, carry-overs and the totals in cents", () => {
    const pricing = computeTenderPricing(rows, zones, { adjustmentPercent: -5, vatRate: 17 });
    expect(pricing.lineTotals).toMatchObject({ a: 294000, b: 20990, c: 30000, d: 0, e: 10000, f: null });
    expect(pricing.totalExclTax).toBe(294000 + 20990);
    expect(pricing.optionsExclTax).toBe(40000);
    expect(pricing.carryByPage).toEqual({ 29: 294000, 30: 314990, 31: 314990 });
    expect(pricing.adjustmentCents).toBe(-15750);
    expect(pricing.offerExclTax).toBe(299240);
    expect(pricing.vatCents).toBe(50871);
    expect(pricing.offerInclTax).toBe(350111);
    expect(pricing.missingPriceRowIds).toEqual(["f"]);
    expect(pricing.itemCount).toBe(4);
    expect(pricing.pricedCount).toBe(3);
  });

  it("writes « 1 234,56 € », the price in words, and the carry-overs in the zones", () => {
    const pricing = computeTenderPricing(rows, zones);
    const byId = new Map(rows.map((row) => [row.rowId, row] as const));
    expect(formatEuros(123456)).toBe("1 234,56 €");
    expect(zoneText(zone("1", "unit_price", 29, "a"), byId, pricing)).toBe("24,50 €");
    expect(zoneText(zone("2", "line_total", 29, "a"), byId, pricing)).toBe("2 940,00 €");
    expect(zoneText(zone("3", "price_in_words", 29, "a"), byId, pricing)).toBe("vingt-quatre euros et cinquante centimes");
    expect(zoneText(zone("4", "unit_price", 30, "d"), byId, pricing)).toBe("PM");
    expect(zoneText(zone("5", "unit_price", 31, "f"), byId, pricing)).toBeNull();
    expect(zoneText(zone("6", "carry_forward", 29), byId, pricing)).toBe("2 940,00 €");
    expect(zoneText(zone("7", "carried", 30), byId, pricing)).toBe("2 940,00 €");
    expect(zoneText(zone("8", "carry_forward", 30), byId, pricing)).toBe("3 149,90 €");
    expect(zoneText(zone("9", "total", 31), byId, pricing)).toBe("3 149,90 €");
    expect(priceInWords(100)).toBe("un euro");
  });
});

describe("AO4 priced file", () => {
  it("stamps the prices into a copy of the original bordereau", async () => {
    const bytes = readFileSync(path.join(DIR, FILE));
    const result = await runTenderPipeline({ sourceType: "pdf_text", mimeType: "application/pdf", fileName: FILE, bytes, aiEnabled: false });
    const prices = new Map<string, number>();
    const rows = result.rows.map((row, index) => {
      const price = row.kind === "item" ? 1000 + index * 125 : null;
      if (price !== null) prices.set(row.rowId, price);
      return { ...row, unitPriceExcludingTax: price };
    });
    const priced = await buildPricedFile({ bytes, mimeType: "application/pdf", fileName: FILE, rows, zones: result.zones, settings: {} });
    expect(priced.fileName).toBe("bordereau-soumission-etancheite - chiffré.pdf");
    expect(priced.written).toBeGreaterThan(rows.filter((row) => row.kind === "item").length * 2);
    // The original is untouched; the copy carries the amounts.
    expect(Buffer.compare(priced.bytes, bytes)).not.toBe(0);
    const pages = await readPdfTextItems(new Uint8Array(priced.bytes));
    const text = pages.map((page) => page.items.map((entry) => entry.text).join(" ")).join(" ");
    const pricing = computeTenderPricing(rows, result.zones);
    for (const [rowId, price] of prices) {
      expect(text).toContain(formatEuros(price));
      expect(text).toContain(formatEuros(pricing.lineTotals[rowId] as number));
    }
    expect(text).toContain(formatEuros(pricing.totalExclTax));
    expect(text).toContain(priceInWords([...prices.values()][0]));
  });

  it("writes into an Excel cell, keeping its style, or inserts it in column order", () => {
    const xml = '<worksheet><sheetData><row r="3"><c r="A3" t="s"><v>0</v></c><c r="E3" s="4"/></row></sheetData></worksheet>';
    expect(writeSheetCell(xml, "E3", 24.5)).toContain('<c r="E3" s="4"><v>24.5</v></c>');
    expect(writeSheetCell(xml, "C3", 3)).toContain('<c r="A3" t="s"><v>0</v></c><c r="C3"><v>3</v></c><c r="E3" s="4"/>');
    expect(writeSheetCell(xml, "D5", "PM")).toContain('<row r="5"><c r="D5" t="inlineStr"><is><t>PM</t></is></c></row>');
  });

  it("fills an Excel bordereau in place (other cells and sheets kept)", async () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["N°", "Désignation", "Unité", "Quantité", "P.U. HT", "Montant HT"],
      ["8.1", "Membrane bitumineuse", "m²", 120, "", ""],
      ["8.2", "Relevés", "ml", 40, "", ""],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Bordereau");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Conditions"]]), "Notes");
    const bytes = new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const result = await runTenderPipeline({ sourceType: "xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName: "b.xlsx", bytes: Buffer.from(bytes), aiEnabled: false });
    const rows = result.rows.map((row) => ({ ...row, unitPriceExcludingTax: row.number === "8.1" ? 2450 : row.number === "8.2" ? 1200 : null }));
    const priced = await buildPricedFile({ bytes, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName: "b.xlsx", rows, zones: [], columnMap: result.columnMap });
    expect(priced.written).toBe(4);
    const back = XLSX.read(priced.bytes, { type: "buffer" });
    expect(back.SheetNames).toEqual(["Bordereau", "Notes"]);
    expect(back.Sheets.Bordereau.E2.v).toBe(24.5);
    expect(back.Sheets.Bordereau.F2.v).toBe(2940);
    expect(back.Sheets.Bordereau.F3.v).toBe(480);
    expect(back.Sheets.Bordereau.B2.v).toBe("Membrane bitumineuse");
    expect(pricedFileName("b.xlsx")).toBe("b - chiffré.xlsx");
  });

  it("fills the price cells of a Word table by position number", async () => {
    const cell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const row = (...cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
    const xml = `<w:body><w:tbl>${row("N°", "Désignation", "Qté", "P.U. HT", "Montant")}${row("8.1", "Membrane", "120", "……", "……")}${row("8.2", "Relevés", "40", "", "")}</w:tbl></w:body>`;
    const { xml: filled, written } = fillDocumentXml(xml, {
      bytes: new Uint8Array(),
      mimeType: "",
      fileName: "b.docx",
      rows: [item("a", 120, 2450, { number: "8.1" }), item("b", 40, null, { number: "8.2" })],
      zones: [],
    });
    expect(written).toBe(2);
    expect(filled).toContain("24,50 €");
    expect(filled).toContain("2 940,00 €");
    expect(filled).not.toContain("……");
    const zip = new JSZip();
    zip.file("word/document.xml", xml);
    const docx = await zip.generateAsync({ type: "uint8array" });
    const priced = await buildPricedFile({ bytes: docx, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName: "b.docx", rows: [item("a", 120, 2450, { number: "8.1" })], zones: [] });
    expect(priced.fileName).toBe("b - chiffré.docx");
    expect(priced.written).toBe(2);
  });
});
