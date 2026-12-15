/**
 * M04/B1: the quote and invoice PDFs print a structured document in its stored order: sections in bold with
 * their number and no amounts, "<number> <description>", "<quantity> <unit>", and "Sous-total section <number>"
 * after the last row of each section (report v3 I16). A legacy document (no structure) prints the frozen text; the
 * quote part of that fixture was refreshed for the v3 quote layout (unit column, no status, French percentages).
 */
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { describe, expect, it } from "vitest";

import { InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import { QuotePdfTemplate } from "@/lib/pdf/QuotePdfTemplate";
import { computeQuoteLine, computeQuoteTotals, type QuoteLineComputationInput } from "@/lib/quote-calculations";
import { legacyPdfInvoice, legacyPdfQuote } from "@/tests/fixtures/quotes/legacy-pdf-documents";
import legacyPdfText from "@/tests/fixtures/quotes/legacy-pdf-text.json";
import { extractPdfText } from "@/tests/setup/pdf-text";

type Line = QuoteLineComputationInput & { name: string; number?: string | null; level?: number; unit?: string | null };

function document(lines: Line[]) {
  const computed = lines.map((line) => ({ ...line, ...computeQuoteLine(line) }));
  const totals = computeQuoteTotals(lines);
  return { lineItems: computed, ...totals };
}

const legacyLines: Line[] = [
  { name: "Carrelage", quantity: 2, unitPriceExcludingTax: 10000, vatRate: 17 },
  { name: "Pose", quantity: 3, unitPriceExcludingTax: 4500, vatRate: 17 },
];

const structured: Line[] = [
  { kind: "section", number: "1", level: 0, name: "GROS OEUVRE", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
  { kind: "section", number: "1.1", level: 1, name: "Terrassements", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
  { kind: "item", number: "1.1.1", level: 2, name: "Decapage", unit: "m2", quantity: 12.5, unitPriceExcludingTax: 1840, vatRate: 17 },
  { kind: "item", number: "1.1.2", level: 2, name: "Fouilles", unit: "m3", quantity: 2, unitPriceExcludingTax: 5000, vatRate: 17 },
  { kind: "section", number: "1.2", level: 1, name: "Fondations", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
  { kind: "item", number: "1.2.1", level: 2, name: "Beton de proprete", unit: "m3", quantity: 1, unitPriceExcludingTax: 12000, vatRate: 17 },
  { kind: "note", level: 2, name: "Evacuation comprise", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
  { kind: "section", number: "2", level: 0, name: "ETANCHEITE", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
  { kind: "item", number: "2.1", level: 1, name: "Membrane", unit: "ml", quantity: 4, unitPriceExcludingTax: 2500, vatRate: 17 },
];

async function quoteText(lines: Line[], locale: "en" | "fr" = "fr") {
  const quote = { quoteNumber: "DEV-2026-001", date: new Date("2026-12-01T00:00:00Z"), status: "draft" as const, clientSnapshot: { fullName: "Client SA" }, validityDays: 30, ...document(lines) };
  const buffer = await renderToBuffer(React.createElement(QuotePdfTemplate, { quote, company: null, locale }) as unknown as React.ReactElement<DocumentProps>);
  return (await extractPdfText(buffer)).join("\n");
}

async function invoiceText(lines: Line[]) {
  const invoice = {
    invoiceNumber: "FAC-2026-001",
    date: new Date("2026-12-01T00:00:00Z"),
    dueDate: new Date("2026-12-31T00:00:00Z"),
    status: "unpaid" as const,
    clientSnapshot: { fullName: "Client SA" },
    ...document(lines),
  };
  const buffer = await renderToBuffer(React.createElement(InvoicePdfTemplate, { invoice, company: null, locale: "fr" }) as unknown as React.ReactElement<DocumentProps>);
  return (await extractPdfText(buffer)).join("\n");
}

/** Text extraction collapses repeated spaces and wraps narrow cells: compare on single-spaced text. */
function positions(raw: string, needles: string[]): number[] {
  const text = raw.replace(/\s+/g, " ");
  let from = 0;
  return needles.map((needle) => {
    const index = text.indexOf(needle.replace(/\s+/g, " "), from);
    from = index < 0 ? from : index + needle.length;
    return index;
  });
}

describe("structured quote PDF", () => {
  it("prints rows in the stored order with numbers, units and subtotals after each section", async () => {
    const text = await quoteText(structured);
    const order = positions(text, [
      "1  GROS OEUVRE",
      "1.1  Terrassements",
      "1.1.1  Decapage",
      "12,5 m2",
      "1.1.2  Fouilles",
      "Sous-total section 1.1",
      "1.2  Fondations",
      "1.2.1  Beton de proprete",
      "Evacuation comprise",
      "Sous-total section 1.2",
      "Sous-total section 1",
      "2  ETANCHEITE",
      "2.1  Membrane",
      "4 ml",
      "Sous-total section 2",
    ]);
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("prints the computed subtotal amounts (230 + 100 = 330; 120; 450; 100)", async () => {
    const text = (await quoteText(structured)).replace(/\s/g, " ");
    expect(text).toMatch(/Sous-total section 1\.1\s+330,00/);
    expect(text).toMatch(/Sous-total section 1\.2\s+120,00/);
    expect(text).toMatch(/Sous-total section 1\s+450,00/);
    expect(text).toMatch(/Sous-total section 2\s+100,00/);
  });

  it("labels subtotals in English for an English quote", async () => {
    expect(await quoteText(structured, "en")).toContain("Subtotal section 1.1");
  });

  it("prints a legacy quote without any structure text (same rows as before M04)", async () => {
    const text = await quoteText(legacyLines);
    expect(text).not.toMatch(/Sous-total/);
    const order = positions(text, ["Carrelage", "2", "Pose", "3"]);
    expect(order.every((index) => index >= 0)).toBe(true);
  });
});

describe("structured invoice PDF", () => {
  it("prints the same structure and subtotals as the quote", async () => {
    const text = await invoiceText(structured);
    const order = positions(text, ["1  GROS OEUVRE", "1.1.1  Decapage", "Sous-total section 1.1", "Sous-total section 1", "2.1  Membrane", "Sous-total section 2"]);
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

/**
 * The part of a document the M04 structure work could change: from the document title to the "Total TTC" amount,
 * without the invoice payment summary. The logo area (R-01), the payment summary (R-03) and the page footer (R-02)
 * were redesigned after Roberto's review and are covered by tests/integration/pdf/invoice-pdf-layout.test.ts.
 */
function documentBody(pages: string[]): string[] {
  const lines = pages.join("\n").split("\n");
  const start = lines.findIndex((line) => line === "D E V I S" || line === "FA C T U R E");
  const end = lines.indexOf("Total TTC") + 2;
  const body = lines.slice(start, end);
  const summaryStart = body.indexOf("RÉSUMÉ DES PAIEMENTS");
  if (summaryStart < 0) return body;
  const summaryEnd = body.indexOf("Total HT", summaryStart);
  return [...body.slice(0, summaryStart), ...body.slice(summaryEnd)];
}

describe("legacy documents (no structure)", () => {
  it("print the same body text as the pre-M04 templates (frozen fixture)", async () => {
    const quote = await renderToBuffer(React.createElement(QuotePdfTemplate, { quote: legacyPdfQuote, company: null, locale: "fr" }) as unknown as React.ReactElement<DocumentProps>);
    const invoice = await renderToBuffer(React.createElement(InvoicePdfTemplate, { invoice: legacyPdfInvoice, company: null, locale: "fr" }) as unknown as React.ReactElement<DocumentProps>);
    const quoteBody = documentBody(await extractPdfText(quote));
    const invoiceBody = documentBody(await extractPdfText(invoice));
    expect(quoteBody.length).toBeGreaterThan(40);
    expect(quoteBody).toEqual(documentBody(legacyPdfText.quote));
    expect(invoiceBody).toEqual(documentBody(legacyPdfText.invoice));
  });
});
