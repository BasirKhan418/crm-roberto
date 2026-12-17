/**
 * Client report 17 Dec 2026, small PDF remarks:
 * - R5 the drawn signature is cropped to its strokes when saved (inkBounds), so it fills the PDF signature box.
 * - R6 the conditions and notes of the quote PDF may break across pages (no big blank gap before them).
 * - R7 the invoice PDF hides « Total HT » before discount and « Remise » when there is no discount.
 * - R11 a credit note has no « Échéance ».
 */
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { describe, expect, it } from "vitest";

import { InvoicePdfTemplate, showInvoiceDiscountRows, showInvoiceDueDate } from "@/lib/pdf/InvoicePdfTemplate";
import type { ProjectBillingPdfData } from "@/lib/pdf/project-billing-pdf";
import { QuotePdfTemplate, type QuotePdfQuote } from "@/lib/pdf/QuotePdfTemplate";
import { inkBounds } from "@/lib/signature/trim-canvas";
import { extractPdfText } from "@/tests/setup/pdf-text";

const line = (name: string, quantity: number, unit: number, discountAmount = 0) => ({
  name,
  quantity,
  baseUnitPriceExcludingTax: unit,
  unitPriceExcludingTax: unit,
  discountPercentage: discountAmount > 0 ? Math.round((discountAmount / (quantity * unit)) * 100) : 0,
  discountAmountExcludingTax: discountAmount,
  vatRate: 17,
  totalExcludingTaxBeforeDiscount: quantity * unit,
  totalExcludingTax: quantity * unit - discountAmount,
  vatAmount: Math.round((quantity * unit - discountAmount) * 0.17),
  totalIncludingTax: Math.round((quantity * unit - discountAmount) * 1.17),
});

function invoiceWith(discount: number) {
  const lines = [line("Pose carrelage", 2, 10000, discount)];
  const net = 20000 - discount;
  const vat = Math.round(net * 0.17);
  return {
    invoiceNumber: "FAC-2026-010",
    date: new Date("2026-12-01T00:00:00Z"),
    dueDate: new Date("2026-12-31T00:00:00Z"),
    status: "unpaid" as const,
    clientSnapshot: { fullName: "ZENITH SARL" },
    lineItems: lines,
    totalExcludingTaxBeforeDiscount: 20000,
    totalDiscountExcludingTax: discount,
    totalExcludingTax: net,
    totalVat: vat,
    totalIncludingTax: net + vat,
  };
}

const creditNoteBilling: ProjectBillingPdfData = {
  kind: "credit_note",
  sequence: null,
  projectNumber: null,
  projectName: null,
  progressLines: [],
  workBilled: null,
  advanceRecovery: null,
  contract: null,
  originalInvoiceNumber: "FAC-2026-009",
  creditNoteReason: "Erreur de facturation",
};

async function invoiceText(invoice: ReturnType<typeof invoiceWith> & { projectBilling?: ProjectBillingPdfData }): Promise<string> {
  const element = React.createElement(InvoicePdfTemplate, { invoice, company: { companyName: "Bâti SARL" }, locale: "fr" });
  const buffer = await renderToBuffer(element as unknown as React.ReactElement<DocumentProps>);
  return (await extractPdfText(buffer)).join("\n");
}

describe("invoice PDF discount rows (R7)", () => {
  it("shows them for a line discount or an overall discount only", () => {
    expect(showInvoiceDiscountRows({ totalDiscountExcludingTax: 0 })).toBe(false);
    expect(showInvoiceDiscountRows({ totalDiscountExcludingTax: 0, globalDiscountExcludingTax: 0 })).toBe(false);
    expect(showInvoiceDiscountRows({ totalDiscountExcludingTax: 150 })).toBe(true);
    expect(showInvoiceDiscountRows({ totalDiscountExcludingTax: 0, globalDiscountExcludingTax: 600 })).toBe(true);
  });

  it("prints no « Remise » and a plain « Total HT » without discount", async () => {
    const text = await invoiceText(invoiceWith(0));
    // (« Remise » is also a column header of the lines table: look at the totals only)
    expect(text).not.toMatch(/Remise\n- /);
    expect(text).not.toContain("Total HT (net)");
    expect(text).toMatch(/Total HT\n200,00/);
  }, 30000);

  it("prints Total HT, Remise and Total HT (net) with a discount", async () => {
    const text = await invoiceText(invoiceWith(2000));
    expect(text).toMatch(/Remise\n- 20,00/);
    expect(text).toContain("Total HT (net)");
  }, 30000);
});

describe("credit note due date (R11)", () => {
  it("hides the due date for a credit note only", () => {
    expect(showInvoiceDueDate("credit_note")).toBe(false);
    expect(showInvoiceDueDate("final")).toBe(true);
    expect(showInvoiceDueDate(undefined)).toBe(true);
  });

  it("prints « Échéance » on an invoice, not on a credit note", async () => {
    // (the label prints in capitals)
    expect(await invoiceText(invoiceWith(0))).toContain("ÉCHÉANCE");
    const creditNote = await invoiceText({ ...invoiceWith(0), projectBilling: creditNoteBilling });
    expect(creditNote).toContain("FAC-2026-009");
    expect(creditNote).not.toContain("ÉCHÉANCE");
    expect(creditNote).not.toContain("31 décembre 2026");
  }, 30000);
});

describe("quote PDF conditions and notes (R6)", () => {
  it("lets long notes flow on from the totals page instead of leaving it blank", async () => {
    const lines = Array.from({ length: 12 }, (_, index) => ({ ...line(`Poste ${index + 1}`, 1, 10000), kind: "item" as const }));
    const quote: QuotePdfQuote = {
      quoteNumber: "DEV-2026-0099",
      date: "2026-12-01T00:00:00.000Z",
      status: "sent",
      clientSnapshot: { fullName: "Client SA" },
      lineItems: lines,
      totalExcludingTaxBeforeDiscount: 120000,
      totalDiscountExcludingTax: 0,
      totalExcludingTax: 120000,
      totalVat: 20400,
      totalIncludingTax: 140400,
      validityDays: 30,
      notes: Array.from({ length: 60 }, (_, index) => `Remarque ${index + 1} : délai d'exécution et accès au chantier à convenir.`).join("\n"),
    };
    const buffer = await renderToBuffer(React.createElement(QuotePdfTemplate, { quote, company: { companyName: "Bâti SARL" }, locale: "fr" }) as unknown as React.ReactElement<DocumentProps>);
    const pages = await extractPdfText(buffer);
    const totals = pages.findIndex((page) => page.includes("Total TTC"));
    const first = pages.findIndex((page) => page.includes("Remarque 1 "));
    const last = pages.findIndex((page) => page.includes("Remarque 60 "));
    // The notes start right under the totals and break across pages (they used to be one unbreakable block that
    // asked for 200 pt more, moved whole to a new page and left the rest of the totals page blank).
    expect(totals).toBeGreaterThanOrEqual(0);
    expect(first).toBe(totals);
    expect(last).toBeGreaterThan(first);
    // The signature block is still printed whole on one page.
    const agreement = pages.filter((page) => page.includes("BON POUR ACCORD"));
    expect(agreement).toHaveLength(1);
  }, 60000);
});

describe("signature trimming (R5)", () => {
  function rgba(width: number, height: number, ink: Array<[number, number]>): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (const [x, y] of ink) {
      const offset = (y * width + x) * 4;
      data.set([17, 24, 39, 255], offset);
    }
    return data;
  }

  it("crops to the drawn pixels plus a margin kept inside the image", () => {
    expect(inkBounds(rgba(100, 50, [[20, 10], [60, 30]]), 100, 50)).toEqual({ x: 20, y: 10, width: 41, height: 21 });
    expect(inkBounds(rgba(100, 50, [[20, 10], [60, 30]]), 100, 50, 8)).toEqual({ x: 12, y: 2, width: 57, height: 37 });
    expect(inkBounds(rgba(100, 50, [[2, 1], [98, 49]]), 100, 50, 8)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
  });

  it("ignores transparent and white pixels", () => {
    const data = rgba(10, 10, []);
    data.set([255, 255, 255, 255], (5 * 10 + 5) * 4);
    data.set([17, 24, 39, 4], (2 * 10 + 2) * 4);
    expect(inkBounds(data, 10, 10)).toBeNull();
  });
});
