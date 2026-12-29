/**
 * Client report 27 Dec 2026, quotes and invoices: one click sends (typed address taken in the click), sending status,
 * default notes, overall discount in the summary only (BUG-03), amount in words (BUG-11), page breaks.
 */
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { describe, expect, it } from "vitest";

import { defaultNotesText } from "@/lib/company-settings/document-notes";
import { invoiceSendState } from "@/lib/invoices/send-state";
import { billingAmountInWords, InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import type { ProjectBillingPdfData } from "@/lib/pdf/project-billing-pdf";
import { computeQuotePdfLines } from "@/lib/pdf/quote-pdf-data";
import { QuotePdfTemplate, type QuotePdfQuote } from "@/lib/pdf/QuotePdfTemplate";
import { mergeTypedRecipients } from "@/lib/send/recipients";
import { extractPdfText } from "@/tests/setup/pdf-text";

const render = async (element: unknown) => (await extractPdfText(await renderToBuffer(element as React.ReactElement<DocumentProps>))).map((page) => page.replace(/\u00a0/g, " "));

describe("typed recipients are part of the click", () => {
  const empty = { to: "", cc: [] as string[] };
  it("takes an address that was typed but not confirmed", () => {
    expect(mergeTypedRecipients({ value: empty, toText: " Client@EG.lu ", ccText: "chef@eg.lu; moa@ville.lu" })).toMatchObject({ value: { to: "client@eg.lu", cc: ["chef@eg.lu", "moa@ville.lu"] }, toText: "", ccText: "", error: null });
  });
  it("keeps the confirmed recipients when nothing is typed, and an invalid address blocks with its text kept", () => {
    const value = { to: "a@eg.lu", cc: ["b@eg.lu"] };
    expect(mergeTypedRecipients({ value, toText: "", ccText: "" })).toMatchObject({ value, error: null });
    expect(mergeTypedRecipients({ value, toText: "", ccText: "pas-une-adresse" })).toMatchObject({ value, ccText: "pas-une-adresse", error: { field: "cc", messageKey: "sendDialog.errors.invalid" } });
    expect(mergeTypedRecipients({ value: empty, toText: "faux", ccText: "" })).toMatchObject({ toText: "faux", error: { field: "to" } });
  });
});

describe("sending status of an invoice", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const send = (status: "pending" | "sent" | "failed", sentAt: string) => ({ status, sentAt, to: "a@eg.lu", ccCount: 1 });
  it.each([
    ["never sent", {}, { status: "not_sent", sentBefore: false }],
    ["sent", { sentAt: "2026-12-27T10:00:01Z", sends: [send("sent", "2026-12-27T10:00:00Z")] }, { status: "sent", to: "a@eg.lu", ccCount: 1, sentBefore: true }],
    ["being sent again", { sentAt: "2026-12-26T10:00:00Z", sends: [send("pending", "2026-12-27T11:59:00Z")] }, { status: "sending", sentBefore: true }],
    ["failed", { sends: [send("failed", "2026-12-27T11:00:00Z")] }, { status: "failed", sentBefore: false }],
    ["pending for hours (process stopped)", { sends: [send("pending", "2026-12-27T02:00:00Z")] }, { status: "not_sent" }],
    ["sent before the send history existed", { sentAt: "2026-05-01T10:00:00Z", sendHistory: [{ sentAt: "2026-05-01T10:00:00Z", to: ["old@eg.lu"], cc: [] }] }, { status: "sent", to: "old@eg.lu" }],
  ])("%s", (_name, input, expected) => {
    expect(invoiceSendState(input as Parameters<typeof invoiceSendState>[0], now)).toMatchObject(expected);
  });
});

it("default notes: the user's language, else the other one, else none", () => {
  expect(defaultNotesText({ fr: " Paiement 30 jours ", en: "30 days" }, "fr")).toBe("Paiement 30 jours");
  expect(defaultNotesText({ fr: null, en: "30 days" }, "fr")).toBe("30 days");
  expect(defaultNotesText({ fr: " ", en: null }, "en")).toBeNull();
  expect(defaultNotesText(null, "fr")).toBeNull();
});

const line = (name: string, cents: number, discountPercentage = 0) => ({ kind: "item", name, quantity: 1, baseUnitPriceExcludingTax: cents, unitPriceExcludingTax: Math.round(cents * (1 - discountPercentage / 100)), discountPercentage, vatRate: 17 });
const quoteOf = (lines: ReturnType<typeof line>[], globalDiscountPercent = 0, extra: Partial<QuotePdfQuote> = {}): QuotePdfQuote => {
  const { lineItems, totals } = computeQuotePdfLines({ lineItems: lines, globalDiscountPercent } as unknown as Parameters<typeof computeQuotePdfLines>[0]);
  return { quoteNumber: "DEV-2026-042", date: "2026-12-01T00:00:00.000Z", status: "sent", clientSnapshot: { fullName: "Client SA", address: "1 rue du Test\nL-1234 Luxembourg" }, lineItems, ...totals, validityDays: 30, ...extra } as QuotePdfQuote;
};
const company = { companyName: "Bâti SARL", phone: "", businessEmail: "", vatNumber: "" };

describe("BUG-03: the overall discount", () => {
  it("quote PDF: only in the summary; a line shows its own discount, on one line", async () => {
    const text = (await render(React.createElement(QuotePdfTemplate, { quote: quoteOf([line("Carrelage", 100_000, 12.5), line("Pose", 50_000)], 3), company, locale: "fr" } as never))).join("\n");
    expect(text).toContain("Remise globale 3 %");
    expect(text).toContain("- 41,25 €"); // 3 % of 875,00 + 500,00
    expect(text.match(/12,5 %/g)).toHaveLength(1); // number and % together, on the line that has it
    expect(text).not.toContain("3,00 %");
    expect(text).toContain("875,00 €");
    expect(text).toContain("500,00 €"); // the net amount of « Pose » is not reduced
    expect(text).toContain("1 333,75 €");
  });

  it("invoice PDF: line discounts and overall discount on separate rows", async () => {
    const quote = quoteOf([line("Carrelage", 100_000, 12.5), line("Pose", 50_000)], 3);
    const invoice = { ...quote, invoiceNumber: "FAC-2026-001", status: "unpaid", quoteNumber: null, dueDate: null };
    const text = (await render(React.createElement(InvoicePdfTemplate, { invoice, company: null, locale: "fr" } as never))).join("\n");
    expect(text).toMatch(/Remise\n- 125,00 €/);
    expect(text).toMatch(/Remise globale 3 %\n- 41,25 €/);
  });
});

const billing = (extra: Partial<ProjectBillingPdfData> = {}): ProjectBillingPdfData => ({
  kind: "progress",
  sequence: 2,
  projectNumber: "CH-1",
  projectName: "Lilas",
  progressLines: [{ number: "1.1", description: "Carrelage", unit: "m²", contractQuantity: 10, previousQuantity: 0, cumulativeQuantity: 5, thisQuantity: 5, cumulativePercent: 50, thisAmountExclTax: 100_000, vatRate: 17 }],
  workBilled: 100_000,
  advanceRecovery: null,
  contract: null,
  originalInvoiceNumber: null,
  creditNoteReason: null,
  retention: null,
  ...extra,
});

describe("BUG-11: amount in words", () => {
  it("is the last figure of the totals", () => {
    expect(billingAmountInWords(billing(), 117_000, "fr")).toBe("Arrêtée la présente situation à la somme de : mille cent soixante-dix euros (montant TTC).");
    expect(billingAmountInWords(billing({ retention: { percent: 10, amount: 11_700, released: false } }), 117_000, "fr")).toBe("Arrêtée la présente situation à la somme de : mille cinquante-trois euros (net à payer).");
    expect(billingAmountInWords(billing({ kind: "final" }), 100, "fr")).toContain("la présente facture");
    expect(billingAmountInWords(billing({ asStatement: true }), 100, "fr")).toContain("Arrêté le présent décompte");
    expect(billingAmountInWords(billing({ kind: "credit_note" }), 117_000, "fr")).toBeNull();
  });

  it("is printed on the progress invoice, not on a standard one", async () => {
    const quote = quoteOf([line("Situation", 100_000)]);
    const invoice = { ...quote, invoiceNumber: "FAC-2026-012", status: "unpaid", quoteNumber: null, dueDate: null };
    const flat = async (value: unknown) => (await render(React.createElement(InvoicePdfTemplate, { invoice: value, company: null, locale: "fr" } as never))).join(" ").replace(/\s+/g, " ");
    expect(await flat({ ...invoice, projectBilling: billing() })).toContain("mille cent soixante-dix euros (montant TTC)");
    expect(await flat(invoice)).not.toContain("à la somme de");
  });
});

describe("page breaks", () => {
  // A table that just fitted the first page used to move to the second one as a whole (first page nearly empty).
  it("the lines start on the first page, whatever their number", async () => {
    for (let count = 4; count <= 34; count += 1) {
      const quote = quoteOf(Array.from({ length: count }, (_, index) => line(`Poste ${index + 1}`, 10_000)));
      const invoice = { ...quote, invoiceNumber: "FAC-2026-001", status: "unpaid", quoteNumber: null, dueDate: null };
      const quotePages = await render(React.createElement(QuotePdfTemplate, { quote, company, locale: "fr" } as never));
      const invoicePages = await render(React.createElement(InvoicePdfTemplate, { invoice, company: null, locale: "fr" } as never));
      expect(quotePages[0], `quote, ${count} lines`).toContain("Poste 1");
      expect(invoicePages[0], `invoice, ${count} lines`).toContain("Poste 1");
      expect(quotePages.length, `quote, ${count} lines`).toBeLessThanOrEqual(2);
      expect(invoicePages.length, `invoice, ${count} lines`).toBeLessThanOrEqual(2);
    }
  }, 120_000);

  it("a short quote with notes and its signature block holds on one page", async () => {
    const quote = quoteOf([line("Dépose", 10_000), line("Pose", 20_000), line("Joints", 5_000)], 0, { notes: "Travaux selon les règles de l'art.\nPaiement à 30 jours.", subject: "Salle de bain", paymentTerms: "30 jours net" });
    const pages = await render(React.createElement(QuotePdfTemplate, { quote, company, locale: "fr" } as never));
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("BON POUR ACCORD");
  });
});
