/**
 * Client report 17 Dec 2026 B3/B4 (+R8): the pure parts of the fix.
 *  - the overall discount of a quote (globalDiscountPercent): totals, VAT on the discounted base per rate;
 *  - work items of a discounted quote add up to the quote's net total;
 *  - numbering: "L-9999" is a postal code, lots are top level;
 *  - header: owner and syndic apart, subject without the « … et consignes » cell;
 *  - R8: an option row is tall enough for its « Option · hors total » badge.
 */
import { describe, expect, it } from "vitest";

import { REVIEW_ROW_HEIGHT, REVIEW_ROW_NOTE_HEIGHT, reviewRowHeight } from "@/components/tenders/rows-editor";
import { computeQuoteTotals } from "@/lib/quote-calculations";
import { cleanSubject, splitOwnerAndSyndic } from "@/lib/tenders/document-info";
import { lotNumberOf, numberingLevel, splitNumbering } from "@/lib/tenders/numbering";
import { buildWorkItemsFromQuoteLines } from "@/lib/work-items/from-quote";

const line = (quantity: number, unitPrice: number, vatRate = 17) => ({ kind: "item", quantity, unitPriceExcludingTax: unitPrice, vatRate });

describe("overall discount of a quote", () => {
  it("0 % keeps the totals of the lines", () => {
    const totals = computeQuoteTotals([line(3, 1999), line(1, 5000, 8)]);
    expect(totals).toMatchObject({ totalExcludingTax: 10997, totalDiscountExcludingTax: 0, globalDiscountExcludingTax: 0, totalVat: 1019 + 400, totalIncludingTax: 10997 + 1419 });
  });

  it("the tester's document: 229 004,08 − 3 % = 222 133,96, TVA 17 % 37 762,77, TTC 259 896,73", () => {
    const totals = computeQuoteTotals([line(1, 22900408)], 3);
    expect(totals).toMatchObject({
      linesExcludingTax: 22900408,
      globalDiscountExcludingTax: 687012,
      totalDiscountExcludingTax: 687012,
      totalExcludingTax: 22213396,
      totalVat: 3776277,
      totalIncludingTax: 25989673,
    });
  });

  it("several VAT rates: the discount is shared pro rata and the parts add up exactly", () => {
    const totals = computeQuoteTotals([line(1, 10001, 17), line(1, 10002, 8), line(1, 3333, 3)], 3.33);
    const discount = Math.round((23336 * 3.33) / 100);
    expect(totals.globalDiscountExcludingTax).toBe(discount);
    expect(totals.totalExcludingTax).toBe(23336 - discount);
    expect(totals.vatByRate.reduce((sum, part) => sum + part.base, 0)).toBe(totals.totalExcludingTax);
    expect(totals.vatByRate.reduce((sum, part) => sum + part.vat, 0)).toBe(totals.totalVat);
    for (const part of totals.vatByRate) expect(part.vat).toBe(Math.round((part.base * part.rate) / 100));
    expect(totals.totalIncludingTax).toBe(totals.totalExcludingTax + totals.totalVat);
  });

  it("work items of a discounted quote add up to the quote's net total", () => {
    const lines = [
      { _id: "a", kind: "item", name: "Installation", quantity: 1, unitPriceExcludingTax: 485000, vatRate: 17, totalExcludingTax: 485000 },
      { _id: "b", kind: "item", name: "Échafaudage", quantity: 1240, unitPriceExcludingTax: 950, vatRate: 17, totalExcludingTax: 1178000 },
      { _id: "c", kind: "item", name: "Pare-vapeur", quantity: 865.4, unitPriceExcludingTax: 820, vatRate: 17, totalExcludingTax: 709628 },
    ];
    let id = 0;
    const drafts = buildWorkItemsFromQuoteLines(lines, () => (id += 1), 3);
    const gross = 485000 + 1178000 + 709628;
    expect(drafts.reduce((sum, draft) => sum + draft.contractAmountExcludingTax, 0)).toBe(gross - Math.round(gross * 0.03));
  });
});

describe("numbering", () => {
  it("never takes the « L » of a postal code as an item number", () => {
    expect(splitNumbering("L-9999 Exempleville")).toBeNull();
    expect(splitNumbering("L - 9999 Exempleville")).toBeNull();
  });

  it("lots are top level and number from their title", () => {
    expect(numberingLevel("LOT 02")).toBe(0);
    expect(numberingLevel("02.3")).toBe(1);
    expect(lotNumberOf("LOT 02")).toBe("02");
  });
});

describe("header of the document", () => {
  it("reads the owner and its syndic apart", () => {
    expect(splitOwnerAndSyndic("Copropriété Résidence Les Tilleuls, représentée par son syndic Gestion Immo Exemple S.à r.l.")).toEqual({
      owner: "Copropriété Résidence Les Tilleuls",
      syndic: "Gestion Immo Exemple S.à r.l.",
    });
    expect(splitOwnerAndSyndic("Commune d'Exempleville")).toEqual({ owner: "Commune d'Exempleville", syndic: null });
  });

  it("drops the « … et consignes » cell carried into the subject", () => {
    expect(cleanSubject("Réfection de l'étanchéité de la toiture-terrasse Instructions et consignes")).toBe("Réfection de l'étanchéité de la toiture-terrasse");
  });
});

describe("R8: option badge", () => {
  it("an option row has room for its second line", () => {
    expect(reviewRowHeight({ issues: [], hidden: false, kind: "item", option: true }, false)).toBe(REVIEW_ROW_NOTE_HEIGHT);
    expect(reviewRowHeight({ issues: [], hidden: false, kind: "item", option: false }, false)).toBe(REVIEW_ROW_HEIGHT);
  });
});
