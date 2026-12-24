/**
 * Client counter-test of 24 Dec 2026, with the client's figures (pure parts):
 *  - P1-01 the discount of a line is a percentage of its total, the typed percentage never changes;
 *  - P1-02 / P1-03 the bordereau of chapter 8 (our own copy of its layout): 7 articles, prices on the quantity line,
 *    carry-overs per page; same reading for its variants;
 *  - section 3: a deleted line or lot leaves the totals and comes back with its price;
 *  - P1-07 overall progress = work billed to date ÷ contract; P2-24, P2-18 / P2-23, P3-22 rules.
 */
import { describe, expect, it } from "vitest";

import { contractOf } from "@/lib/construction/dashboard-calc";
import { isAddressComplete } from "@/lib/address";
import { sectionPercents } from "@/lib/client-reports/helpers";
import { isFarAboveNeed } from "@/lib/materials/over-order";
import { billedProgressPercent } from "@/lib/pdf/project-billing-pdf";
import { readableEmailText, withEmailTokens } from "@/lib/purchasing/email-tokens";
import { computeQuoteLine, computeQuoteTotals, deriveUnitPriceFromDiscount } from "@/lib/quote-calculations";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { computeTenderPricing } from "@/lib/tenders/pricing";
import { deleteRows, lotRowIds, restoreRows, type EditorRow } from "@/lib/tenders/review-editor";
import { unitText } from "@/lib/units/display";
import { buildClientBordereau, CLIENT_CARRY, CLIENT_POSITIONS, CLIENT_TOTAL, type ClientBordereauOptions } from "@/tests/fixtures/tenders/build-bordereau-client";

/** As the quote form sends it: the base price, the typed percentage and the discounted unit price. */
const line = (quantity: number, price: number, discountPercentage: number) => ({ quantity, unitPriceExcludingTax: deriveUnitPriceFromDiscount(price, discountPercentage), baseUnitPriceExcludingTax: price, discountPercentage, vatRate: 17 });

describe("P1-01 discount per line", () => {
  it("450 × 2,20 € − 3 % = 29,70 € off, 960,30 € net; the 3 % stays", () => {
    const computed = computeQuoteLine(line(450, 220, 3));
    expect([computed.discountPercentage, computed.discountAmountExcludingTax, computed.totalExcludingTax]).toEqual([3, 2970, 96030]);
    // Read again from what was stored: still 3 %.
    const again = computeQuoteLine({ ...computed, vatRate: 17 });
    expect([again.discountPercentage, again.totalExcludingTax]).toEqual([3, 96030]);
  });
  it("100 × 24,90 € − 5 % = 124,50 € off, 2 365,50 € net, and the totals add up", () => {
    const computed = computeQuoteLine(line(100, 2490, 5));
    expect([computed.discountAmountExcludingTax, computed.totalExcludingTax]).toEqual([12450, 236550]);
    const totals = computeQuoteTotals([line(450, 220, 3), line(100, 2490, 5)]);
    expect([totals.totalExcludingTax, totals.totalIncludingTax]).toEqual([332580, 389119]);
  });
});

async function read(options: ClientBordereauOptions = {}) {
  return runTenderPipeline({ sourceType: "pdf_text", mimeType: "application/pdf", fileName: "chapitre-8.pdf", bytes: await buildClientBordereau(options), aiEnabled: false });
}
type Result = Awaited<ReturnType<typeof read>>;
const visible = (result: Result) => result.rows.filter((row) => !row.hidden);
const priced = (result: Result) => {
  const items = visible(result).filter((row) => row.kind === "item");
  const price = new Map(items.map((row, index) => [row.rowId, CLIENT_POSITIONS[index].price]));
  return result.rows.map((row) => ({ ...row, unitPriceExcludingTax: price.get(row.rowId) ?? row.unitPriceExcludingTax })) as unknown as EditorRow[];
};
const offer = (rows: EditorRow[], result: Result) => computeTenderPricing(rows as never, result.zones, { vatRate: 17 });

describe("P1-02 / P1-03 bordereau of chapter 8", () => {
  it.each([
    ["plain", {}],
    ["with column headers", { header: true }],
    ["dots glued to the quantity", { glued: true }],
    ["price in words after the quantity", { wordsLast: true }],
    ["another chapter number", { chapter: 12 }],
  ] as Array<[string, ClientBordereauOptions]>)("%s: 7 articles, nothing else", async (_name, options) => {
    const result = await read(options);
    const items = visible(result).filter((row) => row.kind === "item");
    expect(items.map((row) => [row.number, unitText(row.unit), row.quantity])).toEqual(CLIENT_POSITIONS.map((position) => [`${options.chapter ?? 8}.${position.index}`, unitText(position.unit), position.quantity]));
    expect(visible(result).length).toBe(items.length + 1); // the chapter title
    // « Suivi pos. » and the text after the page break stay in the description of the position.
    expect(items[1].description).toMatch(/points singuliers/);
    expect(items.some((row) => /suivi pos|a reporter/i.test(row.description))).toBe(false);
  });

  it("carry-overs 5 400 / 8 352 / 12 052 and total 13 477, each price on its quantity line", async () => {
    const result = await read();
    const pricing = offer(priced(result), result);
    expect(pricing.totalExclTax).toBe(CLIENT_TOTAL);
    expect(CLIENT_CARRY).toEqual([540000, 835200, 1205200]);
    for (const row of visible(result).filter((entry) => entry.kind === "item")) {
      const zones = result.zones.filter((zone) => zone.rowId === row.rowId);
      const unit = zones.find((zone) => zone.kind === "unit_price");
      const total = zones.find((zone) => zone.kind === "line_total");
      expect(unit && total && unit.page === total.page && Math.abs(unit.bbox[1] - total.bbox[1]) < 1, String(row.number)).toBe(true);
    }
  });

  it("section 3: 8.2 deleted → 11 245, the lot deleted → 0, restored → 13 477 with its prices", async () => {
    const result = await read();
    const rows = priced(result);
    const second = rows.find((row) => row.number === "8.2")!;
    const without = deleteRows(rows, new Set([second.rowId]));
    expect(offer(without, result).totalExclTax).toBe(1124500);
    expect(without.find((row) => row.rowId === second.rowId)?.unitPriceExcludingTax).toBe(6200);
    const lot = new Set(lotRowIds(rows, rows.find((row) => row.kind === "section" && !row.hidden)!.rowId));
    const none = deleteRows(rows, lot);
    expect(offer(none, result).totalExclTax).toBe(0);
    expect(offer(restoreRows(none, lot), result).totalExclTax).toBe(CLIENT_TOTAL);
  });
});

describe("P1-07 and the smaller rules", () => {
  it("30,66 € billed on 56,16 € = 54,59 %", () => {
    expect(billedProgressPercent(3066, 5616)).toBe(54.59);
    expect(billedProgressPercent(100, 0)).toBeNull();
  });
  it("Pilotage: a contract made by hand plus its signed amendment (56,16 + 156,00)", () => {
    const amendmentItem = { id: "a", source: "amendment", contractQuantity: 1, unitPriceExclTax: 15600, vatRate: 17 };
    expect(contractOf({ workItems: [amendmentItem], budgetHT: 5616 }, 15600)).toBe(21216);
    expect(contractOf({ workItems: [{ ...amendmentItem, source: "quote" }], budgetHT: 1 }, 5616)).toBe(5616);
  });
  it("client report: one row per line outside a section", () => {
    const item = (id: string, percent: number) => ({ _id: id, kind: "item", parentId: null, description: id, number: id, contractQuantity: 1, completedQuantity: 0, completedPercent: percent });
    expect(sectionPercents([item("1", 100), item("2", 0)], "Autres travaux").map((row) => [row.label, row.percent])).toEqual([["1 1", 100], ["2 2", 0]]);
  });
  it("200 ordered for 1 planned is far above the need; losses and a full pack are not", () => {
    expect(isFarAboveNeed(200, 1)).toBe(true);
    expect(isFarAboveNeed(120, 100)).toBe(false);
    expect(isFarAboveNeed(24, 3, 24)).toBe(false);
    expect(isFarAboveNeed(200, 0)).toBe(false);
  });
  it("an address without postal code and town is incomplete", () => {
    expect(isAddressComplete("12 rue du Bois")).toBe(false);
    expect(isAddressComplete(null)).toBe(false);
    expect(isAddressComplete("12 rue du Bois, L-1234 Luxembourg")).toBe(true);
    expect(isAddressComplete("12 rue du Bois\n1234 Luxembourg")).toBe(true);
  });
  it("no raw code in the send window, the codes come back when sent", () => {
    const text = "Demande {{documentNumber}} – {{supplierName}}";
    const shown = readableEmailText(text, "fr");
    expect(shown).toBe("Demande [numéro] – [nom du fournisseur]");
    expect(withEmailTokens(shown, "fr")).toBe(text);
  });
});
