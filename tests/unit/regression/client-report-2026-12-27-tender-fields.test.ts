/**
 * Client report 27 Dec 2026, P1-03 and the « Marque et produit proposé » fields: carry-overs, total, prices in words
 * and products reach the priced PDF whatever is printed after their label; « : » is never a product.
 */
import { describe, expect, it } from "vitest";

import { readPdfTextItems } from "@/lib/tenders/extract/pdf-text";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { buildPricedFile } from "@/lib/tenders/priced-file";
import type { PricingRow } from "@/lib/tenders/pricing";
import { isCarryLabel, isTotalLabel, PRICE_IN_WORDS_PATTERN, productText, PROPOSED_PRODUCT_PATTERN } from "@/lib/tenders/zones";
import { labelZones } from "@/lib/tenders/zones-labels";
import { extractPdfText } from "@/lib/tenders/extract/pdf-text";
import { buildLabelBordereau, LABEL_MODES } from "@/tests/fixtures/tenders/build-bordereau-labels";

const PRICES: Record<string, number> = { "8.4": 1000, "8.5": 2450, "8.6": 3200, "8.7": 2850 };
const PRODUCTS: Record<string, string> = { "8.4": "Soprema SOPRAVAP", "8.5": "Siplast ADEVAPO", "8.6": "Prefa bande 25", "8.7": "Prefa couvertine" };

const read = async (bytes: Buffer) => runTenderPipeline({ sourceType: "pdf_text", mimeType: "application/pdf", fileName: "bordereau.pdf", bytes, aiEnabled: false });
const pageTexts = async (bytes: Uint8Array) => (await readPdfTextItems(new Uint8Array(bytes))).map((page) => page.items.map((item) => item.text).join(" ").replace(/\s+/g, " "));

describe("fields announced by a label only", () => {
  it.each(LABEL_MODES)("%s: every field is found and written", async (mode) => {
    const bytes = await buildLabelBordereau(mode);
    const { rows, zones } = await read(bytes);
    const items = rows.filter((row) => row.kind === "item");
    expect(items.map((row) => [row.number, row.quantity, row.proposedProduct ?? null, Boolean(row.requiresDatasheet)])).toEqual([
      ["8.4", 40, null, false],
      ["8.5", 40, null, false],
      ["8.6", 40, null, true],
      ["8.7", 40, null, true],
    ]);
    const count = (kind: string) => zones.filter((zone) => zone.kind === kind).length;
    expect([count("unit_price"), count("line_total"), count("price_in_words"), count("proposed_product"), count("carry_forward"), count("carried"), count("total")]).toEqual([4, 4, 4, 4, 1, 1, 1]);
    for (const zone of zones) expect(zone.bbox[0] + zone.bbox[2]).toBeLessThanOrEqual(595.28);

    const priced = rows.map((row) => (row.kind === "item" ? { ...row, unitPriceExcludingTax: PRICES[row.number!], proposedProduct: PRODUCTS[row.number!] } : row)) as unknown as PricingRow[];
    const file = await buildPricedFile({ bytes, mimeType: "application/pdf", fileName: "bordereau.pdf", rows: priced, zones });
    const [first, second] = await pageTexts(file.bytes);
    // 40 × 10,00 + 40 × 24,50 = 1 380,00; + 40 × 32,00 + 40 × 28,50 = 3 800,00.
    for (const text of ["dix euros", "vingt-quatre euros cinquante centimes", "Soprema SOPRAVAP", "Siplast ADEVAPO", "1 380,00 €"]) expect(first).toContain(text);
    for (const text of ["trente-deux euros", "vingt-huit euros cinquante centimes", "Prefa bande 25", "Prefa couvertine", "1 380,00 €", "3 800,00 €"]) expect(second).toContain(text);
  });

  it("completes a tender imported earlier without touching its fields", async () => {
    const bytes = await buildLabelBordereau("vector");
    const { rows, zones } = await read(bytes);
    const kept = zones.filter((zone) => zone.kind === "unit_price" || zone.kind === "line_total");
    const engine = await extractPdfText(new Uint8Array(bytes));
    let id = 0;
    const input = { lines: engine.lines, rows, pages: engine.pages!, makeId: () => `z${(id += 1)}` };
    const added = labelZones({ ...input, zones: kept });
    expect(added.map((zone) => zone.kind).sort()).toEqual([...Array(1).fill("carried"), "carry_forward", ...Array(4).fill("price_in_words"), ...Array(4).fill("proposed_product"), "total"].sort());
    expect(labelZones({ ...input, zones: [...kept, ...added] })).toEqual([]);
  });
});

describe("labels", () => {
  it("reads the usual wordings", () => {
    for (const text of ["P.u.e.t.l. :", "PUETL", "P.U. en toutes lettres", "Prix unitaire (en toutes lettres) :", "En toutes lettres :"]) expect(PRICE_IN_WORDS_PATTERN.test(text), text).toBe(true);
    for (const text of ["Marque et produit proposé :", "Marque et type proposés", "Produit proposé : ....", "Marque / produit proposé", "Marque et produit :", "- Fabricant et modèle proposé"]) expect(PROPOSED_PRODUCT_PATTERN.test(text), text).toBe(true);
    for (const text of ["Marque des tuiles à conserver", "Produit de nettoyage", "Marque et produit au choix de l'architecte"]) expect(PROPOSED_PRODUCT_PATTERN.test(text), text).toBe(false);
  });
  it("a sentence is not a carry-over, a VAT or lot line is not the total", () => {
    expect([isCarryLabel("A REPORTER"), isCarryLabel("REPORT : ......"), isCarryLabel("Report de la page 29 :"), isCarryLabel("Report des charges sur la dalle")]).toEqual([true, true, true, false]);
    expect([isTotalLabel("TOTAL CHAPITRE 8 :"), isTotalLabel("Total HTVA"), isTotalLabel("Total TTC"), isTotalLabel("Total TVA 17 %"), isTotalLabel("Sous-total")]).toEqual([true, true, false, false, false]);
    expect([isTotalLabel("TOTAL CHAPITRE 8", { general: true }), isTotalLabel("TOTAL GÉNÉRAL HT :", { general: true }), isTotalLabel("Total", { general: true })]).toEqual([false, true, true]);
  });
  it("punctuation is not a product", () => {
    expect([productText(" : "), productText("……"), productText(": Soprema"), productText(null)]).toEqual([null, null, "Soprema", null]);
  });
});
