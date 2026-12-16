/**
 * Roberto's review of the invoice PDF (R-01..R-03):
 * - R-01 the company logo has no frame or grey box, sits left-aligned in a wide area, and keeps its aspect ratio
 *   (square, landscape, portrait): never stretched or cropped. Without a logo the company name stands in.
 * - R-02 the legal identifiers and the page number are in a footer repeated on every page.
 * - R-03 the payment summary reads Total dû / Déjà payé / Reste à payer, consistent with Total TTC and the payments.
 */
import React from "react";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import { QuotePdfTemplate } from "@/lib/pdf/QuotePdfTemplate";
import { PDF_LOGO_AREA } from "@/lib/pdf/PdfLogo";
import { extractPdfText } from "@/tests/setup/pdf-text";

const line = (name: string, quantity: number, unit: number) => ({
  name,
  quantity,
  baseUnitPriceExcludingTax: unit,
  unitPriceExcludingTax: unit,
  discountPercentage: 0,
  discountAmountExcludingTax: 0,
  vatRate: 17,
  totalExcludingTaxBeforeDiscount: quantity * unit,
  totalExcludingTax: quantity * unit,
  vatAmount: Math.round(quantity * unit * 0.17),
  totalIncludingTax: Math.round(quantity * unit * 1.17),
});

const invoice = {
  invoiceNumber: "FAC-2026-002",
  date: new Date("2026-12-01T00:00:00Z"),
  dueDate: new Date("2026-12-31T00:00:00Z"),
  status: "partial_paid" as const,
  clientSnapshot: { fullName: "ZENITH SARL", email: "compta@zenith.lu" },
  lineItems: [line("Entretien annuel", 1, 18900), line("Plaquettes de frein", 2, 11850)],
  totalExcludingTaxBeforeDiscount: 42600,
  totalDiscountExcludingTax: 0,
  totalExcludingTax: 42600,
  totalVat: 7242,
  totalIncludingTax: 49842,
  payments: [{ amount: 20000, method: "bank_transfer", type: "partial" as const, paidAt: new Date("2026-12-05T10:00:00Z"), createdAt: null }],
  legalMentions: "Pénalités de retard : taux d'intérêt légal majoré de 8 points.",
};

const company = {
  companyName: "Garage Martin SARL",
  vatNumber: "LU12345678",
  rcsNumber: "B123456",
  matriculeNumber: "2019 2400 123",
  businessAuthorizationNumber: "10012345/0",
  logoUrl: null as string | null,
};

async function pngLogo(width: number, height: number): Promise<string> {
  const buffer = await sharp({ create: { width, height, channels: 4, background: { r: 11, g: 91, b: 211, alpha: 1 } } }).png().toBuffer();
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

async function renderInvoice(overrides: { invoice?: Record<string, unknown>; logoUrl?: string | null } = {}) {
  const element = React.createElement(InvoicePdfTemplate, {
    invoice: { ...invoice, ...overrides.invoice },
    company: { ...company, logoUrl: overrides.logoUrl ?? null },
    locale: "fr",
  } as never) as unknown as React.ReactElement<DocumentProps>;
  return renderToBuffer(element);
}

/** Where and how large every image of page 1 is drawn, in PDF points (from the content stream's transform). */
async function drawnImages(buffer: Uint8Array): Promise<Array<{ x: number; y: number; width: number; height: number }>> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 }).promise;
  const page = await document.getPage(1);
  const { fnArray, argsArray } = await page.getOperatorList();
  const viewportHeight = page.view[3];
  const stack: number[][] = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  const multiply = (m: number[], n: number[]) => [
    n[0] * m[0] + n[1] * m[2],
    n[0] * m[1] + n[1] * m[3],
    n[2] * m[0] + n[3] * m[2],
    n[2] * m[1] + n[3] * m[3],
    n[4] * m[0] + n[5] * m[2] + m[4],
    n[4] * m[1] + n[5] * m[3] + m[5],
  ];
  const images: Array<{ x: number; y: number; width: number; height: number }> = [];
  fnArray.forEach((fn, index) => {
    if (fn === pdfjs.OPS.save) stack.push(matrix);
    else if (fn === pdfjs.OPS.restore) matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === pdfjs.OPS.transform) matrix = multiply(matrix, argsArray[index] as number[]);
    else if (fn === pdfjs.OPS.paintImageXObject) {
      const width = Math.abs(matrix[0]);
      const height = Math.abs(matrix[3]);
      const bottom = Math.min(matrix[5], matrix[5] + matrix[3]);
      images.push({ x: matrix[4], y: viewportHeight - bottom - height, width, height });
    }
  });
  await document.destroy();
  return images;
}

describe("R-01 invoice PDF logo", () => {
  it.each([
    ["square", 400, 400],
    ["landscape", 1200, 300],
    ["portrait", 300, 600],
    ["very wide", 2000, 200],
  ])("draws a %s logo left-aligned with its own aspect ratio, inside the logo area", async (_name, width, height) => {
    const images = await drawnImages(await renderInvoice({ logoUrl: await pngLogo(width, height) }));
    expect(images).toHaveLength(1);
    const [logo] = images;
    // Same ratio as the file: not stretched.
    expect(logo.width / logo.height).toBeCloseTo(width / height, 1);
    // Fits the area entirely (contain): not cropped; uses the full width or the full height of the area.
    expect(logo.width).toBeLessThanOrEqual(PDF_LOGO_AREA.width + 0.5);
    expect(logo.height).toBeLessThanOrEqual(PDF_LOGO_AREA.height + 0.5);
    expect(Math.max(logo.width / PDF_LOGO_AREA.width, logo.height / PDF_LOGO_AREA.height)).toBeCloseTo(1, 1);
    // Against the left margin of the page (34 pt).
    expect(logo.x).toBeCloseTo(34, 0);
  });

  it("prints no 'NO LOGO' box: the company name stands in for a missing logo (invoice and quote)", async () => {
    const invoiceText = (await extractPdfText(await renderInvoice())).join("\n");
    expect(invoiceText).not.toMatch(/NO LOGO|AUCUN LOGO/);
    expect(invoiceText.split("\n")[0]).toBe("Garage Martin SARL");

    const quote = await renderToBuffer(
      React.createElement(QuotePdfTemplate, {
        quote: { ...invoice, quoteNumber: "DEV-2026-002", status: "sent", validityDays: 30 },
        company,
        locale: "fr",
      } as never) as unknown as React.ReactElement<DocumentProps>
    );
    const quoteText = (await extractPdfText(quote)).join("\n");
    expect(quoteText).not.toMatch(/NO LOGO|AUCUN LOGO/);
    expect(quoteText).toContain("DEV-2026-002 · Page 1/1");
    // Client report 16 Dec 2026: the validity is printed once, in the conditions, no longer in the footer.
    expect(quoteText).not.toContain("Devis valable 30 jours.");
    expect(quoteText).toContain("Valable jusqu'au 31/12/2026");
  });
});

describe("R-03 invoice PDF payment summary", () => {
  it("shows Total dû, Déjà payé and Reste à payer consistent with Total TTC and the payments", async () => {
    const text = (await extractPdfText(await renderInvoice())).join("\n");
    expect(text).toMatch(/Partiellement payée/);
    expect(text).toMatch(/Total dû\n498,42 €/);
    expect(text).toMatch(/Déjà payé\n- 200,00 €/);
    expect(text).toMatch(/Reste à payer\n298,42 €/);
    expect(text).toMatch(/Total TTC\n498,42 €/);
  });

  it("shows nothing left to pay for a paid invoice", async () => {
    const text = (
      await extractPdfText(
        await renderInvoice({
          invoice: {
            status: "paid",
            payments: [{ amount: 49842, method: "card", type: "full", paidAt: new Date("2026-12-05T10:00:00Z"), createdAt: null }],
          },
        })
      )
    ).join("\n");
    expect(text).toMatch(/Payée/);
    expect(text).toMatch(/Déjà payé\n- 498,42 €/);
    expect(text).toMatch(/Reste à payer\n0,00 €/);
  });
});

describe("R-02 invoice PDF legal information", () => {
  it("repeats a short company footer text on every page", async () => {
    const lineItems = Array.from({ length: 40 }, (_, index) => line(`Prestation ${index + 1}`, 1, 1000));
    const pages = await extractPdfText(await renderInvoice({ invoice: { footerText: "Garage Martin depuis 1998.", lineItems } }));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page) => expect(page).toContain("Garage Martin depuis 1998."));
  });

  it("repeats the identifiers and the page number in the footer of every page", async () => {
    const lineItems = Array.from({ length: 40 }, (_, index) => line(`Prestation ${index + 1}`, 1, 1000));
    const pages = await extractPdfText(await renderInvoice({ invoice: { lineItems } }));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, index) => {
      expect(page).toContain("TVA :\nLU12345678");
      expect(page).toContain("Matricule :\n2019 2400 123");
      expect(page).toContain("RCS :\nB123456");
      expect(page).toContain("Autorisation d'établissement :\n10012345/0");
      expect(page).toContain(`FAC-2026-002 · Page ${index + 1}/${pages.length}`);
    });
    // The legal mentions are printed once, after the totals.
    const text = pages.join("\n");
    expect(text.match(/MENTIONS LÉGALES/g)).toHaveLength(1);
    expect(text.indexOf("MENTIONS LÉGALES")).toBeGreaterThan(text.indexOf("Total TTC"));
  });

  it("keeps a long company footer text in the page flow instead of the page footer", async () => {
    const footerText = `UNIQUE-START ${"conditions particulières de vente et de garantie ".repeat(6)}UNIQUE-END`;
    const lineItems = Array.from({ length: 40 }, (_, index) => line(`Prestation ${index + 1}`, 1, 1000));
    const pages = await extractPdfText(await renderInvoice({ invoice: { footerText, lineItems } }));
    expect(pages.length).toBeGreaterThan(1);
    const text = pages.join("\n");
    expect(text.match(/UNIQUE-START/g)).toHaveLength(1);
    expect(text.match(/UNIQUE-END/g)).toHaveLength(1);
  });
});
