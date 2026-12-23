/**
 * Client report 16 Dec 2026: the quote PDF prints the VAT per rate (« TVA 17 % »), labels the bank details, writes the
 * validity once, keeps the signature block whole (client report 17 Dec 2026 R6: no longer with what precedes it), and
 * prints the « Lu et approuvé » mention inside the signature frame.
 */
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { describe, expect, it } from "vitest";

import { QuotePdfTemplate, quoteVatRows, type QuotePdfCompany, type QuotePdfQuote } from "@/lib/pdf/QuotePdfTemplate";
import { extractPdfText } from "@/tests/setup/pdf-text";

function line(name: string, cents: number, vatRate = 17) {
  const vatAmount = Math.round((cents * vatRate) / 100);
  return {
    name,
    quantity: 1,
    baseUnitPriceExcludingTax: cents,
    unitPriceExcludingTax: cents,
    discountPercentage: 0,
    vatRate,
    totalExcludingTaxBeforeDiscount: cents,
    discountAmountExcludingTax: 0,
    totalExcludingTax: cents,
    vatAmount,
    totalIncludingTax: cents + vatAmount,
  };
}

function quoteWith(lines: ReturnType<typeof line>[], extra: Partial<QuotePdfQuote> = {}): QuotePdfQuote {
  const totalExcludingTax = lines.reduce((sum, item) => sum + item.totalExcludingTax, 0);
  const totalVat = lines.reduce((sum, item) => sum + item.vatAmount, 0);
  return {
    quoteNumber: "DEV-2026-0042",
    date: "2026-12-01T00:00:00.000Z",
    status: "sent",
    clientSnapshot: { fullName: "Client SA", address: "1 rue du Test\nL-1234 Luxembourg" },
    lineItems: lines,
    totalExcludingTaxBeforeDiscount: totalExcludingTax,
    totalDiscountExcludingTax: 0,
    totalExcludingTax,
    totalVat,
    totalIncludingTax: totalExcludingTax + totalVat,
    validityDays: 30,
    ...extra,
  };
}

const company: QuotePdfCompany = { companyName: "Bâti SARL", bankName: "BIL", iban: "LU28 0019 4006 4475 0000", bic: "BILLLULL" };

async function pages(quote: QuotePdfQuote, locale: "fr" | "en" = "fr"): Promise<string[]> {
  const buffer = await renderToBuffer(React.createElement(QuotePdfTemplate, { quote, company, locale }) as unknown as React.ReactElement<DocumentProps>);
  return extractPdfText(buffer);
}

describe("quote PDF (client report 16 Dec 2026)", () => {
  it("groups the VAT per rate, ascending, from the priced articles only", () => {
    expect(quoteVatRows({ lineItems: [line("a", 10000, 17), line("b", 5000, 8), line("c", 2000, 17), { ...line("titre", 0, 0), kind: "section" }] })).toEqual([
      { rate: 8, vatAmount: 400 },
      { rate: 17, vatAmount: 2040 },
    ]);
    expect(quoteVatRows({ lineItems: [] })).toEqual([]);
  });

  it("prints « TVA 17 % » per rate, labelled bank details and the validity once", async () => {
    const text = (await pages(quoteWith([line("Carrelage", 10000, 17), line("Fourniture", 5000, 8)]))).join("\n");
    expect(text).toContain("TVA 17 %");
    expect(text).toContain("TVA 8 %");
    // (the no-break space before « : » comes out of the PDF as a plain space)
    expect(text).toMatch(/Banque\s: BIL/);
    expect(text).toMatch(/IBAN\s: LU28 0019 4006 4475 0000/);
    expect(text).toMatch(/BIC\s: BILLLULL/);
    expect(text).not.toContain("Devis valable");
    expect(text.match(/Validit/g)?.length ?? 0).toBe(1);
  });

  it("labels the bank details in English", async () => {
    const text = (await pages(quoteWith([line("Tiles", 10000)]), "en")).join("\n");
    expect(text).toContain("VAT 17%");
    expect(text).toContain("Bank: BIL");
    expect(text).toContain("IBAN: LU28");
  });

  // Client report 17 Dec 2026 (R6): the blocks before the signature no longer move to the next page with it (that
  // left large blank gaps); only the signature block itself stays whole. It used to assert that the conditions were
  // always on the signature's page.
  it("keeps the signature block whole, after the conditions, whatever the number of lines", async () => {
    for (let count = 8; count <= 30; count += 1) {
      const result = await pages(quoteWith(Array.from({ length: count }, (_, index) => line(`Poste ${index + 1}`, 10000))));
      const agreementPage = result.findIndex((page) => page.includes("BON POUR ACCORD"));
      const conditionsPage = result.findIndex((page) => page.includes("Validit"));
      expect(agreementPage).toBeGreaterThanOrEqual(0);
      expect(conditionsPage).toBeGreaterThanOrEqual(0);
      expect(conditionsPage).toBeLessThanOrEqual(agreementPage);
      const agreementText = result[agreementPage].slice(result[agreementPage].indexOf("BON POUR ACCORD"));
      expect(agreementText).toContain("Signature");
    }
  }, 120000);

  it("prints the approval mention once signed", async () => {
    const text = (await pages(quoteWith([line("Carrelage", 10000)], { signedStatus: "signed", signedAt: "2026-12-10T00:00:00.000Z", signerName: "Jean Client", approvalText: "Lu et approuvé, bon pour accord" }))).join("\n");
    expect(text).toContain("Lu et approuvé, bon pour accord");
  });
});
