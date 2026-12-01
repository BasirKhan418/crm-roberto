/**
 * M02/B4: quote / invoice PDFs with custom field rows render; without them the layout is unchanged.
 */
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import { buildPdfExtras } from "@/lib/custom-fields/pdf-server";
import { InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import { QuotePdfTemplate } from "@/lib/pdf/QuotePdfTemplate";
import { makeClient, makeCompany, makeCustomFieldDefinition, makeQuote, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const line = {
  name: "Carrelage",
  quantity: 2,
  baseUnitPriceExcludingTax: 10000,
  unitPriceExcludingTax: 10000,
  discountPercentage: 0,
  vatRate: 17,
  totalExcludingTaxBeforeDiscount: 20000,
  discountAmountExcludingTax: 0,
  totalExcludingTax: 20000,
  vatAmount: 3400,
  totalIncludingTax: 23400,
};

const quoteData = {
  quoteNumber: "DEV-2026-001",
  date: new Date("2026-12-01T00:00:00Z"),
  status: "draft" as const,
  clientSnapshot: { fullName: "Client SA", email: "c@example.test" },
  lineItems: [line],
  totalExcludingTaxBeforeDiscount: 20000,
  totalDiscountExcludingTax: 0,
  totalExcludingTax: 20000,
  totalVat: 3400,
  totalIncludingTax: 23400,
  validityDays: 30,
};

const invoiceData = {
  invoiceNumber: "FAC-2026-001",
  date: new Date("2026-12-01T00:00:00Z"),
  dueDate: new Date("2026-12-31T00:00:00Z"),
  status: "unpaid" as const,
  clientSnapshot: { fullName: "Client SA" },
  lineItems: [line],
  totalExcludingTaxBeforeDiscount: 20000,
  totalDiscountExcludingTax: 0,
  totalExcludingTax: 20000,
  totalVat: 3400,
  totalIncludingTax: 23400,
};

async function renderQuote(extra: Record<string, unknown> = {}) {
  return renderToBuffer(
    React.createElement(QuotePdfTemplate, { quote: { ...quoteData, ...extra }, company: null, locale: "fr" }) as unknown as React.ReactElement<DocumentProps>
  );
}

async function renderInvoice(extra: Record<string, unknown> = {}) {
  return renderToBuffer(
    React.createElement(InvoicePdfTemplate, { invoice: { ...invoiceData, ...extra }, company: null, locale: "fr" }) as unknown as React.ReactElement<DocumentProps>
  );
}

const rows = [
  { label: "Chantier", value: "Esch-sur-Alzette" },
  { label: "Surface", value: "12,5 m²" },
];

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await CustomFieldDefinition.init();
});

describe("PDF templates with custom field rows", () => {
  it("renders a quote PDF with 2 custom fields, legal mentions and footer text", async () => {
    const buffer = await renderQuote({ customFieldRows: rows, legalMentions: "TVA non applicable.", footerText: "Merci." });
    expect(buffer.length).toBeGreaterThan(1024);
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("renders an invoice PDF with custom fields", async () => {
    const buffer = await renderInvoice({ customFieldRows: rows, legalMentions: "Pénalités de retard." });
    expect(buffer.length).toBeGreaterThan(1024);
  });

  it("keeps the layout stable without custom fields (empty rows = no block)", async () => {
    const before = await renderQuote();
    const empty = await renderQuote({ customFieldRows: [], legalMentions: null, footerText: "" });
    expect(Math.abs(empty.length - before.length) / before.length).toBeLessThanOrEqual(0.02);
    const withRows = await renderQuote({ customFieldRows: rows });
    expect(withRows.length).toBeGreaterThan(before.length);

    const invoiceBefore = await renderInvoice();
    const invoiceEmpty = await renderInvoice({ customFieldRows: [] });
    expect(Math.abs(invoiceEmpty.length - invoiceBefore.length) / invoiceBefore.length).toBeLessThanOrEqual(0.02);
  });
});

describe("buildPdfExtras and the quote PDF route", () => {
  it("builds rows from showOnPdf definitions of the record's company only", async () => {
    const company = await makeCompany({ name: "Alpha" });
    const other = await makeCompany({ name: "Beta" });
    const admin = await makeUser({ companyId: company._id, role: "administrator" });
    await makeCustomFieldDefinition({ companyId: company._id, createdBy: admin._id, entity: "quote", key: "site", type: "text", showOnPdf: true, label: { en: "Site", fr: "Chantier" }, order: 0 });
    await makeCustomFieldDefinition({ companyId: company._id, createdBy: admin._id, entity: "quote", key: "internal", type: "text", showOnPdf: false });
    await makeCustomFieldDefinition({ companyId: other._id, createdBy: admin._id, entity: "quote", key: "foreign", type: "text", showOnPdf: true });

    const extras = await buildPdfExtras({ companyId: company._id, entity: "quote", customFields: { site: "Esch", internal: "x", foreign: "y" }, locale: "fr" });
    expect(extras.customFieldRows).toEqual([{ label: "Chantier", value: "Esch" }]);
    expect(await buildPdfExtras({ companyId: company._id, entity: "quote", customFields: {}, locale: "fr" })).toEqual({});
    expect(await buildPdfExtras({ companyId: "bad", entity: "quote", customFields: { site: "x" }, locale: "fr" })).toEqual({});
  });

  it("GET /api/quotes/[id]/pdf returns a PDF for a quote with printed custom fields", async () => {
    const company = await makeCompany({ name: "Alpha" });
    const admin = await makeUser({ companyId: company._id, role: "administrator" });
    await makeCustomFieldDefinition({ companyId: company._id, createdBy: admin._id, entity: "quote", key: "site", type: "text", showOnPdf: true });
    const client = await makeClient({ userId: admin._id, companyId: company._id });
    const quote = await makeQuote({ userId: admin._id, companyId: company._id, client, status: "draft", sequence: 1 });
    const { default: Quote } = await import("@/db/models/Quote");
    await Quote.collection.updateOne({ _id: quote._id }, { $set: { customFields: { site: "Esch" } } });

    session.user = { id: String(admin._id), name: admin.name, email: admin.email, role: "administrator", companyId: String(company._id) };
    const { GET } = await import("@/app/api/quotes/[id]/pdf/route");
    const { NextRequest } = await import("next/server");
    const response = await GET(new NextRequest(new URL(`/api/quotes/${quote._id}/pdf?locale=fr`, "http://localhost")), {
      params: Promise.resolve({ id: String(quote._id) }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(Buffer.from(await response.arrayBuffer()).length).toBeGreaterThan(1024);
  });
});
