/** Client functional test report 16 Dec 2026, I6: HT / TVA / TTC read from a supplier invoice (lib/expenses/ocr-amounts.ts). */
import { describe, expect, it } from "vitest";

import { labelledAmounts, ocrMoneyCents, projectInText, reconcileOcrAmounts } from "@/lib/expenses/ocr-amounts";

const LU = { defaultVatRate: 17, allowedVatRates: [0, 3, 8, 14, 17] };

const INVOICE = `MATÉRIAUX DU NORD S.A.
Facture n° F-2026-1187 du 12/12/2026
N° TVA LU12345678
Chantier : CH-2026-004 — 12 rue des Tilleuls, L-1234 Luxembourg
Ciment CEM II 32,5 R   120 sacs   1 450,00
Treillis soudé          40 u       3 100,88
Total HT                           4 550,88 €
TVA 17 %                             773,65 €
Total TTC                          5 324,53 €`;

describe("ocrMoneyCents", () => {
  it.each([
    [4550.88, 455088],
    ["4 550,88 €", 455088],
    ["4550.88", 455088],
    ["4.550,88", 455088],
    ["abc", null],
    [-3, null],
  ])("%j → %j", (input, expected) => {
    expect(ocrMoneyCents(input)).toBe(expected);
  });
});

describe("labelledAmounts", () => {
  it("reads Total HT, TVA (rate and amount) and Total TTC, ignoring the VAT number line", () => {
    expect(labelledAmounts(INVOICE)).toEqual({ incl: 532453, excl: 455088, vat: 77365, rate: 17 });
  });

  it("two VAT rates: the amounts add up, no single rate", () => {
    const text = "Total HT 200,00\nTVA 3 % 3,00\nTVA 17 % 17,00\nNet à payer 220,00";
    expect(labelledAmounts(text)).toEqual({ incl: 22000, excl: 20000, vat: 2000, rate: null });
  });
});

describe("reconcileOcrAmounts", () => {
  it("the client's case: the AI repeated the net as the TTC with 0 % VAT; the receipt's totals win", () => {
    const result = reconcileOcrAmounts({ ai: { amountInclVat: 4550.88, amountExclVat: 4550.88, vatAmount: null, vatRate: 0 }, ocrText: INVOICE, ...LU });
    expect(result).toEqual({ amountInclVatCents: 532453, amountExclVatCents: 455088, vatAmountCents: 77365, vatRate: 17, vatRateAssumed: false });
  });

  it("the TTC repeating the net is dropped when VAT is known, even without labelled text", () => {
    const result = reconcileOcrAmounts({ ai: { amountInclVat: 100, amountExclVat: 100, vatAmount: 17 }, ocrText: "", ...LU });
    expect(result).toMatchObject({ amountInclVatCents: 11700, amountExclVatCents: 10000, vatAmountCents: 1700, vatRate: 17 });
  });

  it("only a TTC and no rate anywhere: the company's default rate, flagged as assumed (never 0 %)", () => {
    const result = reconcileOcrAmounts({ ai: { amountInclVat: "117,00" }, ocrText: "Ticket de caisse\nMerci", ...LU });
    expect(result).toEqual({ amountInclVatCents: 11700, amountExclVatCents: 10000, vatAmountCents: 1700, vatRate: 17, vatRateAssumed: true });
  });

  it("TTC and HT read: the rate is the one they imply, snapped to an allowed rate", () => {
    const result = reconcileOcrAmounts({ ai: { amountInclVat: 108.01, amountExclVat: 100 }, ocrText: "", ...LU });
    expect(result).toMatchObject({ vatRate: 8, vatAmountCents: 801, amountInclVatCents: 10801 });
  });

  it("nothing read gives null", () => {
    expect(reconcileOcrAmounts({ ai: {}, ocrText: "Bonjour", ...LU })).toBeNull();
  });
});

describe("projectInText", () => {
  const projects = [
    { id: "p1", number: "CH-2026-004", name: "Rénovation façade", siteAddress: { street: "12 rue des Tilleuls", postalCode: "L-1234" } },
    { id: "p2", number: "CH-2026-005", name: "Extension maison Weber", siteAddress: { street: "3 route d'Arlon", postalCode: "L-8008" } },
  ];

  it("finds the project by its number or its site address", () => {
    expect(projectInText(INVOICE, projects)).toBe("p1");
    expect(projectInText("Livraison 3 route d'Arlon L-8008 Strassen", projects)).toBe("p2");
    expect(projectInText("Chantier extension maison Weber", projects)).toBe("p2");
  });

  it("no match or several matches give null", () => {
    expect(projectInText("Facture sans référence", projects)).toBeNull();
    expect(projectInText("CH-2026-004 et CH-2026-005", projects)).toBeNull();
    // Client report 17 Dec 2026 (R19): a 2-word name ("Rénovation façade") is now enough; a single word is not.
    expect(projectInText("rénovation façade", projects)).toBe("p1");
    expect(projectInText("rénovation", projects)).toBeNull();
  });
});
