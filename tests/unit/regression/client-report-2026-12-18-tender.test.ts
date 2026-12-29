/**
 * Client report 18 Dec 2026 B3 (Word) / B4 (PDF): the pure parts of the fix.
 *  - W3: the overall discount printed on each line (« 3,00 % »), line discounts that add up to the cent;
 *  - W5: « PM » / « Inclus » are articles at 0 € that keep their mention, never « lines without price »;
 *  - W2: the subject never starts with a linking word (« … et consignes »);
 *  - W6 / P7: conditions with bullets (« □ »), wrapped, one note per label;
 *  - P4: a remark under a lot title is not part of the title; « Lot 01 » in any case inside the table;
 *  - units « — » (empty) and « m².sem » (compound);
 *  - the AI step: not used for a Word file with a clean table; the document's structure wins when it is used.
 */
import { describe, expect, it } from "vitest";

import type { TenderRowRecord } from "@/db/repository/tender";
import { computeQuotePdfLines, unpricedItemCount } from "@/lib/pdf/quote-pdf-data";
import { applyGlobalDiscountToLines, computeQuoteLine, computeQuoteTotals, lineMentionOf, lineMentionText } from "@/lib/quote-calculations";
import { shouldUseAi } from "@/lib/tenders/ai-structure";
import { classifyLines, finalizeRows, type DraftRow } from "@/lib/tenders/classify";
import { detectDocumentInfo, leadingLabel, type DocumentInfoRow } from "@/lib/tenders/document-info";
import { htmlBlocks } from "@/lib/tenders/extract/docx";
import { layoutPages, type PositionedItem } from "@/lib/tenders/extract/layout";
import type { RawLine } from "@/lib/tenders/extract/types";
import { lotNumberOf, splitNumbering } from "@/lib/tenders/numbering";
import { isPlaceholderToken } from "@/lib/tenders/parse-number";
import { applyRowEdits, itemsMissingQuantity, recomputeTenderRows, rowsToCheck, type TenderRowEdit } from "@/lib/tenders/review";
import { importedTotals, missingQuantityRowIds, rowMention, toRowEdits, type EditorRow } from "@/lib/tenders/review-editor";
import { isAcceptedUnit, isCompoundUnit, normalizeUnit } from "@/lib/tenders/units";
import { mergeAiRows, type AiRow } from "@/lib/tenders/validate";
import { COMPLEX_EXPECTED, COMPLEX_ROWS } from "@/tests/fixtures/tenders/build-complex-tender";

const cents = (text: string) => Math.round(Number(text.replace(/\s/g, "").replace(",", ".")) * 100);

/** The priced articles of the tester's document that count in the total (options are outside it). */
function documentLines() {
  return COMPLEX_ROWS.flatMap((row) => {
    if (row.kind !== "item" || COMPLEX_EXPECTED.options.includes(row.number)) return [];
    const priced = /\d/.test(row.price);
    return [
      {
        kind: "item",
        name: row.number,
        quantity: Number(row.quantity.replace(/\s/g, "").replace(",", ".")) || 1,
        unitPriceExcludingTax: priced ? cents(row.price) : 0,
        vatRate: 17,
        ...(row.number === COMPLEX_EXPECTED.memo ? { mention: "pm" } : row.number === COMPLEX_EXPECTED.included ? { mention: "included" } : {}),
      },
    ];
  });
}

describe("W3: the overall discount shown on each line", () => {
  const lines = documentLines();
  const computed = lines.map((line) => computeQuoteLine(line));

  it("the tester's document: 3,00 % on each priced line, Σ discounts 6 870,12 €, Σ lines 222 133,96 €", () => {
    expect(lines).toHaveLength(27);
    expect(computed.reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(22900408);
    const printed = applyGlobalDiscountToLines(computed, 3);
    const priced = printed.filter((line) => line.totalExcludingTaxBeforeDiscount !== 0);
    expect(priced).toHaveLength(25);
    expect(priced.every((line) => line.discountPercentage === 3)).toBe(true);
    expect(printed.reduce((sum, line) => sum + line.discountAmountExcludingTax, 0)).toBe(687012);
    expect(printed.reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(22213396);
    // Each line discount is 3 % of the line, to the cent (never more than 1 cent from the rounded value).
    printed.forEach((line, index) => {
      expect(Math.abs(line.discountAmountExcludingTax - (computed[index].totalExcludingTax * 3) / 100)).toBeLessThan(1);
      expect(line.unitPriceExcludingTax).toBe(computed[index].unitPriceExcludingTax);
      expect(line.totalExcludingTax).toBe(computed[index].totalExcludingTax - line.discountAmountExcludingTax);
    });
    // The lines at 0 € (« PM », « Inclus ») are untouched.
    expect(printed.filter((line) => line.totalExcludingTaxBeforeDiscount === 0).every((line) => line.discountPercentage === 0 && line.discountAmountExcludingTax === 0)).toBe(true);
    // Same totals as the quote.
    const totals = computeQuoteTotals(lines, 3);
    expect(totals).toMatchObject({ globalDiscountExcludingTax: 687012, totalExcludingTax: 22213396, totalVat: 3776277, totalIncludingTax: 25989673 });
  });

  it("without an overall discount the lines are returned as they are (other quotes do not change)", () => {
    expect(applyGlobalDiscountToLines(computed, 0)).toBe(computed);
    expect(applyGlobalDiscountToLines(computed, null)).toBe(computed);
  });

  it("several VAT rates and a line with its own discount: the parts add up to the quote's totals", () => {
    const input = [
      { kind: "item", quantity: 3, unitPriceExcludingTax: 3333, vatRate: 17 },
      { kind: "item", quantity: 1, unitPriceExcludingTax: 10001, vatRate: 8 },
      { kind: "item", quantity: 7, unitPriceExcludingTax: 10000, vatRate: 17, discountPercentage: 10 },
      { kind: "item", quantity: 1, unitPriceExcludingTax: 1, vatRate: 3 },
      // A title between the articles takes no part of the discount.
      { kind: "section", quantity: 1, unitPriceExcludingTax: 0, vatRate: 0 },
    ];
    const mixed = input.map((line) => computeQuoteLine(line));
    const printed = applyGlobalDiscountToLines(mixed, 3.33);
    const totals = computeQuoteTotals(input, 3.33);
    expect(printed[4]).toEqual(mixed[4]);
    expect(printed.reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(totals.totalExcludingTax);
    expect(printed.reduce((sum, line) => sum + line.discountAmountExcludingTax, 0)).toBe(totals.totalDiscountExcludingTax);
    for (const part of totals.vatByRate) {
      expect(printed.filter((line) => line.vatRate === part.rate).reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(part.base);
    }
    expect(printed[0].discountPercentage).toBe(3.33);
    // 10 % then 3,33 % = 13 %.
    expect(printed[2].discountPercentage).toBe(13);
  });

  // Client report 27 Dec 2026 (BUG-03): the overall discount is printed in the summary only (it used to be on each line).
  it("the PDF lines carry the mention but not the overall discount, which is in the totals", () => {
    const quote = { lineItems: lines.map((line) => ({ ...line, baseUnitPriceExcludingTax: line.unitPriceExcludingTax, discountPercentage: 0 })), globalDiscountPercent: 3 };
    const { lineItems, totals } = computeQuotePdfLines(quote as unknown as Parameters<typeof computeQuotePdfLines>[0]);
    expect(lineItems.filter((line) => line.totalExcludingTaxBeforeDiscount !== 0).every((line) => line.discountPercentage === 0)).toBe(true);
    expect(lineItems.reduce((sum, line) => sum + line.discountAmountExcludingTax, 0)).toBe(0);
    expect(lineItems.reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(totals.linesExcludingTax);
    expect(totals).toMatchObject({ linesExcludingTax: 22900408, globalDiscountExcludingTax: 687012, totalExcludingTax: 22213396, totalIncludingTax: 25989673 });
    expect(lineItems.find((line) => line.name === COMPLEX_EXPECTED.memo)).toMatchObject({ mention: "pm", totalExcludingTax: 0 });
    expect(lineItems.find((line) => line.name === COMPLEX_EXPECTED.included)).toMatchObject({ mention: "included", totalExcludingTax: 0 });
    expect(lineItems.filter((line) => "mention" in line)).toHaveLength(2);
  });
});

describe("W5: « PM » / « Inclus »", () => {
  it("a quote line shows its mention only while it is an article without a price", () => {
    expect(lineMentionOf({ kind: "item", mention: "pm", unitPriceExcludingTax: 0 })).toBe("pm");
    expect(lineMentionOf({ kind: "item", mention: "included", unitPriceExcludingTax: 0, baseUnitPriceExcludingTax: 0 })).toBe("included");
    expect(lineMentionOf({ kind: "item", mention: "pm", unitPriceExcludingTax: 1200 })).toBeNull();
    expect(lineMentionOf({ kind: "note", mention: "pm", unitPriceExcludingTax: 0 })).toBeNull();
    expect(lineMentionOf({ kind: "item", unitPriceExcludingTax: 0 })).toBeNull();
    expect(lineMentionOf({ kind: "item", mention: "autre", unitPriceExcludingTax: 0 })).toBeNull();
    expect(lineMentionText("pm", "fr")).toBe("PM");
    expect(lineMentionText("included", "fr")).toBe("Inclus");
    expect(lineMentionText("included", "en")).toBe("Included");
  });

  it("a « PM » / « Inclus » line is not a « line without price » of the send dialog", () => {
    const item = (extra: Record<string, unknown>) => ({ kind: "item", name: "x", quantity: 1, unitPriceExcludingTax: 0, baseUnitPriceExcludingTax: 0, discountPercentage: 0, vatRate: 17, ...extra });
    const quote = { lineItems: [item({ mention: "pm" }), item({ mention: "included" }), item({}), item({ unitPriceExcludingTax: 500, baseUnitPriceExcludingTax: 500 })] };
    expect(unpricedItemCount(quote as unknown as Parameters<typeof unpricedItemCount>[0])).toBe(1);
  });

  const mapped = (columns: NonNullable<RawLine["columns"]>, line: number): RawLine => ({ text: Object.values(columns).join(" "), cells: Object.values(columns), columns, sourceRef: { line }, physical: false });

  it("the import reads the mention from the price / total cell, « — » is an empty unit, nothing to check", () => {
    const drafts = classifyLines(
      [
        mapped({ number: "LOT 01", description: "INSTALLATION DE CHANTIER" }, 1),
        mapped({ number: "01.1", description: "Installation", unit: "ens", quantity: "1", unitPrice: "4 850,00", total: "4 850,00" }, 2),
        mapped({ number: "01.2", description: "Constat d'huissier", unit: "—", quantity: "—", unitPrice: "—", total: "PM" }, 3),
        mapped({ number: "01.3", description: "Nettoyage de fin de chantier", unit: "ens", quantity: "1", unitPrice: "Inclus", total: "Inclus" }, 4),
        mapped({ number: "01.4", description: "Location de benne", unit: "m².sem", quantity: "2 480,00", unitPrice: "0,45", total: "1 116,00" }, 5),
      ],
      { hasNumberColumn: true }
    );
    const rows = finalizeRows(drafts);
    expect(rows.map((row) => [row.kind, row.number, row.unit, row.quantity, row.unitPriceExcludingTax, row.mention ?? null, row.issues])).toEqual([
      ["section", "LOT 01", null, null, null, null, []],
      ["item", "01.1", "ens", 1, 485000, null, []],
      ["item", "01.2", null, 1, 0, "pm", []],
      ["item", "01.3", "ens", 1, 0, "included", []],
      ["item", "01.4", "m².sem", 2480, 45, null, []],
    ]);
    expect(rowsToCheck(rows)).toEqual([]);
    expect(itemsMissingQuantity(rows)).toEqual([]);
    const editor = rows as unknown as EditorRow[];
    expect(missingQuantityRowIds(editor)).toEqual([]);
    // « lines without price » of the review screen: none (the two mentions do not count).
    expect(importedTotals(editor)).toMatchObject({ unpriced: 0, totalCents: 485000 + 111600 });
  });

  const stored = (extra: Partial<TenderRowRecord>): TenderRowRecord => ({
    rowId: "a",
    order: 0,
    originalOrder: 0,
    kind: "item",
    number: "01.5",
    level: 1,
    parentRowId: null,
    description: "Constat d'huissier",
    unit: null,
    unitNormalized: null,
    quantity: 1,
    unitPriceExcludingTax: 0,
    vatRate: 17,
    sourceRef: { line: 1 },
    confidence: 1,
    issues: [],
    editedByUser: false,
    hidden: false,
    mention: "pm",
    ...extra,
  });
  const edit = (row: TenderRowRecord, extra: Partial<TenderRowEdit> = {}): TenderRowEdit => ({
    rowId: row.rowId,
    kind: row.kind,
    number: row.number,
    description: row.description,
    unit: row.unit,
    quantity: row.quantity,
    unitPriceExcludingTax: row.unitPriceExcludingTax,
    vatRate: row.vatRate,
    hidden: row.hidden,
    ...extra,
  });

  it("the review keeps the mention until a price is typed on the line", () => {
    const row = stored({});
    const kept = applyRowEdits({ current: [row], snapshot: [row], edits: [edit(row, { description: "Constat d'huissier avant travaux" })] });
    if (!kept.ok) throw new Error("refused");
    expect(kept.rows[0].mention).toBe("pm");
    expect(recomputeTenderRows(kept.rows)[0]).toMatchObject({ mention: "pm", issues: [] });

    const priced = applyRowEdits({ current: [row], snapshot: [row], edits: [edit(row, { unitPriceExcludingTax: 35000 })] });
    if (!priced.ok) throw new Error("refused");
    expect(priced.rows[0].mention ?? null).toBeNull();
    expect(priced.rows[0]).toMatchObject({ unitPriceExcludingTax: 35000, editedByUser: true });

    const removed = applyRowEdits({ current: [row], snapshot: [row], edits: [edit(row, { mention: null })] });
    if (!removed.ok) throw new Error("refused");
    expect(removed.rows[0].mention ?? null).toBeNull();
  });

  it("the review screen sends the mention only for rows that have one", () => {
    const base = { rowId: "a", kind: "item", number: "01.5", description: "x", unit: null, quantity: 1, vatRate: 17, hidden: false } as unknown as EditorRow;
    expect(rowMention({ kind: "item", mention: "pm", unitPriceExcludingTax: 0 })).toBe("pm");
    expect(rowMention({ kind: "item", mention: "pm", unitPriceExcludingTax: null })).toBe("pm");
    expect(rowMention({ kind: "item", mention: "included", unitPriceExcludingTax: 1200 })).toBeNull();
    expect(rowMention({ kind: "note", mention: "pm", unitPriceExcludingTax: 0 })).toBeNull();
    expect(toRowEdits([{ ...base, unitPriceExcludingTax: 0, mention: "pm" }])[0].mention).toBe("pm");
    expect(toRowEdits([{ ...base, unitPriceExcludingTax: 900, mention: "pm" }])[0].mention).toBeNull();
    expect("mention" in toRowEdits([{ ...base, unitPriceExcludingTax: 900 }])[0]).toBe(false);
  });
});

describe("units and placeholders", () => {
  it("« — » alone is an empty cell; « m².sem » is a unit", () => {
    for (const token of ["—", "–", "-", "/", "…", " — "]) expect(isPlaceholderToken(token)).toBe(true);
    for (const token of ["", null, "m²", "1", "-5", "PM"]) expect(isPlaceholderToken(token)).toBe(false);
    expect(isCompoundUnit("m².sem")).toBe(true);
    expect(isCompoundUnit("m2/mois")).toBe(true);
    expect(isCompoundUnit("xyz.sem")).toBe(false);
    expect(isAcceptedUnit("m².sem")).toBe(true);
    expect(isAcceptedUnit("ens")).toBe(true);
    expect(isAcceptedUnit("bidule")).toBe(false);
    // The canonical unit list is unchanged.
    expect(normalizeUnit("m².sem")).toBeNull();
  });
});

describe("P4: lot titles", () => {
  it("« Lot 01 — … » is a lot in any letter case; above the table it stays the title of the document", () => {
    expect(splitNumbering("Lot 01 — Installation de chantier")).toEqual({ number: "Lot 01", rest: "Installation de chantier" });
    expect(splitNumbering("LOT 02 — TOITURE-TERRASSE")).toEqual({ number: "LOT 02", rest: "TOITURE-TERRASSE" });
    expect(lotNumberOf("Lot 01")).toBe("01");
    expect(splitNumbering("Lot 03 - Menuiseries", { upperCaseLotOnly: true })).toBeNull();
    expect(splitNumbering("LOT 03 - Menuiseries", { upperCaseLotOnly: true })).toEqual({ number: "LOT 03", rest: "Menuiseries" });
    expect(splitNumbering("Lotissement des Prés")).toBeNull();

    const line = (text: string, index: number, columns?: RawLine["columns"]): RawLine => ({ text, cells: [text], ...(columns ? { columns } : {}), sourceRef: { line: index }, physical: false });
    const rows = classifyLines(
      [
        line("Lot 03 - Menuiseries intérieures", 1),
        line("N° Désignation", 2, { number: "1", description: "PORTES" }),
        line("Lot 04 — Peinture", 3, { description: "Lot 04 — Peinture" }),
        line("4.1 Peinture", 4, { number: "4.1", description: "Peinture des portes", unit: "u", quantity: "3" }),
      ],
      { hasNumberColumn: true }
    );
    expect(rows.map((row) => [row.kind, row.number, row.description])).toEqual([
      ["note", null, "Lot 03 - Menuiseries intérieures"],
      ["section", "1", "PORTES"],
      ["section", "Lot 04", "Peinture"],
      ["item", "4.1", "Peinture des portes"],
    ]);
  });

  /** One text item per cell, 10 pt high. */
  const item = (text: string, x: number, y: number): PositionedItem => ({ text, x, y, width: text.length * 5, height: 10 });

  it("PDF: a remark under a lot title is a line of its own, a wrapped designation is one article", () => {
    // Centred header cells: « N° » starts right of the numbers, « Désignation » right of the designations.
    const items: PositionedItem[] = [
      item("N°", 48, 60), item("Désignation", 180, 60), item("U", 400, 60), item("Qté", 450, 60), item("PU HT", 500, 60), item("Total HT", 550, 60),
      item("LOT 02 — TOITURE-TERRASSE", 40, 80),
      item("Surface de référence : 865,40 m² (toiture principale).", 40, 95),
      item("02.1", 40, 110), item("Dépose de l'étanchéité existante, y compris relevés et", 78, 110), item("m²", 400, 110), item("865,40", 450, 110), item("12,40", 500, 110), item("10 730,96", 550, 110),
      item("évacuation en décharge agréée", 78, 122),
      item("02.2", 40, 137), item("Pare-vapeur bitumineux soudé en plein, épaisseur 3", 78, 137), item("m²", 400, 137), item("865,40", 450, 137), item("8,20", 500, 137), item("7 096,28", 550, 137),
      item("mm", 78, 149),
    ];
    const layout = layoutPages([{ page: 1, items }]);
    expect(layout.headerDetected).toBe(true);
    const rows = finalizeRows(classifyLines(layout.lines, { hasNumberColumn: true }));
    expect(rows.map((row) => [row.kind, row.number, row.description, row.quantity, row.issues])).toEqual([
      ["section", "LOT 02", "TOITURE-TERRASSE", null, []],
      ["note", null, "Surface de référence : 865,40 m² (toiture principale).", null, []],
      ["item", "02.1", "Dépose de l'étanchéité existante, y compris relevés et évacuation en décharge agréée", 865.4, []],
      ["item", "02.2", "Pare-vapeur bitumineux soudé en plein, épaisseur 3 mm", 865.4, []],
    ]);
  });

  it("Word: a merged cell keeps its place in the table (the text is in the first of its columns)", () => {
    const blocks = htmlBlocks(
      "<table><tr><td>N°</td><td>Désignation</td><td>U</td><td>Qté</td></tr>" +
        '<tr><td colspan="4">LOT 01 — INSTALLATION DE CHANTIER</td></tr>' +
        '<tr><td colspan="3">TOTAL LOT 01 HT</td><td>18 946,00</td></tr></table>'
    );
    const table = blocks.find((block) => block.kind === "table");
    expect(table && table.kind === "table" ? table.rows : null).toEqual([
      ["N°", "Désignation", "U", "Qté"],
      ["LOT 01 — INSTALLATION DE CHANTIER", "", "", ""],
      ["TOTAL LOT 01 HT", "", "", "18 946,00"],
    ]);
  });
});

describe("W2 / W6 / P7: header and conditions", () => {
  it("a cell « … et consignes » is never the subject", () => {
    expect(leadingLabel("Objet et consignes")).toEqual({});
    expect(leadingLabel("Règlement de consultation et consignes")).toEqual({});
    expect(leadingLabel("Objet : Réfection de la toiture")).toMatchObject({ project: "Réfection de la toiture" });
  });

  const row = (kind: DocumentInfoRow["kind"], description: string, number: string | null = null, extra: Partial<DocumentInfoRow> = {}): DocumentInfoRow => ({ kind, number, level: 0, description, ...extra });

  it("conditions with « □ » bullets, a wrapped line and a repeated delay: one note per label, payment terms read", () => {
    const { info, hidden } = detectDocumentInfo([
      row("note", "Réhabilitation de la toiture-terrasse"),
      row("section", "INSTALLATION", "LOT 01"),
      row("item", "Installation de chantier", "01.1"),
      row("subtotal", "TOTAL GÉNÉRAL HT 1 000,00"),
      row("note", "CONDITIONS PARTICULIÈRES"),
      row("note", "□ Conditions de paiement : acompte de 30 % à la commande, solde à la réception. Paiement à 30 jours fin de mois"),
      row("note", "□ Validité de l'offre : 90 jours"),
      row("note", "□ Délai d'exécution : 14 semaines"),
      row("note", "□ Délai d'exécution : 14 semaines à compter de l'ordre de service, hors intempéries"),
      row("note", "□ Retenue de garantie : 5 % du montant des travaux, libérée à la réception"),
      row("note", "□ Assurances : responsabilité civile et décennale en cours de validité"),
      row("note", "Bon pour accord"),
      row("note", "Date :"),
    ]);
    expect(info.paymentTerms).toBe("acompte de 30 % à la commande, solde à la réception. Paiement à 30 jours fin de mois");
    expect(info.validityDays).toBe(90);
    const delays = info.notes.filter((note) => /^Délai d'exécution/i.test(note));
    expect(delays).toEqual(["Délai d'exécution : 14 semaines à compter de l'ordre de service, hors intempéries"]);
    expect(info.notes.some((note) => /^Retenue de garantie : 5 %/.test(note))).toBe(true);
    expect(info.notes.some((note) => /^Assurances : /.test(note))).toBe(true);
    // No bullet glyph in what the quote prints, no duplicate.
    expect(info.notes.every((note) => !/[□☐▪•]/.test(note))).toBe(true);
    expect(new Set(info.notes).size).toBe(info.notes.length);
    // Everything after the table is out of the quote lines (conditions, signature).
    for (let index = 3; index <= 12; index += 1) expect(hidden.has(index)).toBe(true);
  });
});

describe("AI step", () => {
  const drafts = (issues: number, total: number) => Array.from({ length: total }, (_, index) => ({ issues: index < issues ? ["unit_unknown"] : [] })) as unknown as DraftRow[];

  it("a Word file with a clean price table is read without the AI, like a text PDF", () => {
    expect(shouldUseAi({ aiEnabled: true, sourceType: "docx", drafts: drafts(0, 40), headerDetected: true })).toBe(false);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "pdf_text", drafts: drafts(0, 40), headerDetected: true })).toBe(false);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "docx", drafts: drafts(0, 40), headerDetected: false })).toBe(true);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "docx", drafts: drafts(5, 40), headerDetected: true })).toBe(true);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "pdf_scan", drafts: drafts(0, 40), headerDetected: true })).toBe(true);
    expect(shouldUseAi({ aiEnabled: false, sourceType: "pdf_scan", drafts: drafts(0, 40), headerDetected: false })).toBe(false);
  });

  it("when the AI is used, the structure, numbers, mention and option of the document win", () => {
    const columns = (value: NonNullable<RawLine["columns"]>, index: number): RawLine => ({ text: Object.values(value).join(" "), cells: Object.values(value), columns: value, sourceRef: { line: index }, physical: false });
    const lines = [
      columns({ number: "LOT 04", description: "OPTIONS ET VARIANTES (non comprises dans le total de l'offre)" }, 1),
      columns({ number: "OPT-1", description: "Végétalisation extensive", unit: "m²", quantity: "320,00", unitPrice: "58,00", total: "18 560,00" }, 2),
      columns({ number: "04.2", description: "Constat d'huissier", unit: "—", quantity: "—", unitPrice: "—", total: "PM" }, 3),
      columns({ number: "04.3", description: "Protection des abords", unit: "ens", quantity: "1", unitPrice: "1 200,00", total: "1 200,00" }, 4),
    ];
    const deterministic = classifyLines(lines, { hasNumberColumn: true });
    // What the AI got wrong for the tester: a quantity read as 32, a « PM » priced, the unit changed, an article as a note.
    const ai: AiRow[] = [
      { sourceLineIndexes: [0], kind: "section", number: null, description: "LOT 04 OPTIONS ET VARIANTES (non comprises dans le total de l'offre)", unit: null, quantity: null, unitPrice: null },
      { sourceLineIndexes: [1], kind: "item", number: "1", description: "Végétalisation extensive", unit: "m2", quantity: 32, unitPrice: 5.8 },
      { sourceLineIndexes: [2], kind: "note", number: null, description: "Constat d'huissier", unit: null, quantity: null, unitPrice: null },
      { sourceLineIndexes: [3], kind: "item", number: "04.3", description: "Protection des abords", unit: "ens", quantity: 1, unitPrice: 1200 },
    ];
    const merged = finalizeRows(mergeAiRows({ lines, deterministic, chunks: [{ start: 0, end: lines.length, rows: ai }] }).rows);
    const expected = finalizeRows(deterministic);
    const view = (rows: TenderRowRecord[]) => rows.map((entry) => [entry.kind, entry.number, entry.unit, entry.quantity, entry.unitPriceExcludingTax, entry.mention ?? null, Boolean(entry.option)]);
    expect(view(merged)).toEqual(view(expected));
    expect(view(merged)).toEqual([
      ["section", "LOT 04", null, null, null, null, false],
      ["item", "OPT-1", "m²", 320, 5800, null, true],
      ["item", "04.2", null, 1, 0, "pm", true],
      ["item", "04.3", "ens", 1, 120000, null, true],
    ]);
  });
});
