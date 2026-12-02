/**
 * M04/B1: structured quotes (sections, notes, numbering, units, decimal quantities) are saved through the
 * quote routes, validated by kind, and converted to invoices with the same structure and totals.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { computeQuoteTotals } from "@/lib/quote-calculations";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { createQuoteSchema } from "@/validators/quote.schema";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let clientId: string;

const structuredLines = [
  { kind: "section", number: "1", level: 0, name: "GROS ŒUVRE", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "section", number: "1.1", level: 1, name: "Terrassements", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "item", number: "1.1.1", level: 2, name: "Décapage de la terre végétale", unit: "m²", quantity: 12.5, unitPriceExcludingTax: 1840, vatRate: 17, sourceRowId: "row-a" },
  { kind: "item", number: "1.1.2", level: 2, name: "Fouilles en rigole", unit: "m³", quantity: 3.333, unitPriceExcludingTax: 4500, vatRate: 17 },
  { kind: "note", level: 2, name: "Évacuation des terres comprise.", quantity: 0, unitPriceExcludingTax: 0, vatRate: 0 },
  { kind: "section", number: "2", level: 0, name: "ÉTANCHÉITÉ", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "item", number: "2.1", level: 1, name: "Membrane bitumineuse", unit: "ml", quantity: 40, unitPriceExcludingTax: 2250, discountPercentage: 10, vatRate: 8 },
];

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Structured");
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Client Chantier" });
  clientId = String(client._id);
  session.user = A.admin;
});

async function createStructuredQuote() {
  const { POST } = await import("@/app/api/quotes/route");
  const response = await POST(request("/api/quotes", "POST", { clientId, lineItems: structuredLines }));
  expect(response.status).toBe(201);
  return (await response.json()).data as { _id: string; lineItems: Array<Record<string, unknown>>; totalExcludingTax: number; totalVat: number; totalIncludingTax: number };
}

describe("structured quote lines", () => {
  it("saves sections, notes, numbering, units and decimal quantities in order", async () => {
    const quote = await createStructuredQuote();
    expect(quote.lineItems.map((line) => [line.kind, line.number, line.level, line.unit, line.quantity])).toEqual([
      ["section", "1", 0, null, 0],
      ["section", "1.1", 1, null, 0],
      ["item", "1.1.1", 2, "m²", 12.5],
      ["item", "1.1.2", 2, "m³", 3.333],
      ["note", null, 2, null, 0],
      ["section", "2", 0, null, 0],
      ["item", "2.1", 1, "ml", 40],
    ]);
    expect(quote.lineItems[2].sourceRowId).toBe("row-a");
    expect(quote.lineItems[2].totalExcludingTax).toBe(23000);
    expect(quote.lineItems[3].totalExcludingTax).toBe(14999);
    const expected = computeQuoteTotals(structuredLines);
    expect(quote.totalExcludingTax).toBe(expected.totalExcludingTax);
    expect(quote.totalExcludingTax).toBe(23000 + 14999 + 90000);
    expect(quote.totalIncludingTax).toBe(expected.totalIncludingTax);

    const { GET } = await import("@/app/api/quotes/[id]/route");
    const detail = (await (await GET(request(`/api/quotes/${quote._id}`), params(quote._id))).json()).data;
    expect(detail.lineItems.map((line: { name: string }) => line.name)).toEqual(structuredLines.map((line) => line.name));
  });

  it("zeroes the money of section and note rows sent with a price", async () => {
    const { POST } = await import("@/app/api/quotes/route");
    const response = await POST(
      request("/api/quotes", "POST", {
        clientId,
        lineItems: [
          { kind: "section", number: "A", name: "Lot A", quantity: 3, unitPriceExcludingTax: 999, discountPercentage: 5, vatRate: 17 },
          { name: "Legacy line", quantity: 2, unitPriceExcludingTax: 1000, vatRate: 17 },
        ],
      })
    );
    expect(response.status).toBe(201);
    const quote = (await response.json()).data;
    expect(quote.lineItems[0]).toMatchObject({ kind: "section", quantity: 0, unitPriceExcludingTax: 0, totalExcludingTax: 0 });
    expect(quote.lineItems[1]).toMatchObject({ kind: "item", number: null, level: 0, unit: null, quantity: 2, totalExcludingTax: 2000 });
    expect(quote.totalExcludingTax).toBe(2000);
  });

  it("refuses an item with quantity 0 (400 on the API, validation error on the model)", async () => {
    const parsed = createQuoteSchema.safeParse({ clientId, lineItems: [{ kind: "item", name: "Zero", quantity: 0, unitPriceExcludingTax: 100, vatRate: 17 }] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({ path: ["lineItems", 0, "quantity"], message: "__i18n__:quoteStructure.validation.quantityPositive" });

    const { POST } = await import("@/app/api/quotes/route");
    const response = await POST(request("/api/quotes", "POST", { clientId, lineItems: [{ name: "Zero", quantity: 0, unitPriceExcludingTax: 100, vatRate: 17 }] }));
    expect(response.status).toBe(400);

    const quote = await createStructuredQuote();
    const doc = await Quote.findOne({ _id: quote._id, companyId: A.companyId });
    doc!.lineItems[2].quantity = 0;
    await expect(doc!.save()).rejects.toThrow(/Quantity must be greater than 0 for an item/);
  });

  it("refuses more than 3 decimals and a priced section at the model level", async () => {
    const parsed = createQuoteSchema.safeParse({ clientId, lineItems: [{ name: "Too precise", quantity: 1.2345, unitPriceExcludingTax: 100, vatRate: 17 }] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].message).toBe("__i18n__:quoteStructure.validation.quantityDecimals");

    const quote = await createStructuredQuote();
    const doc = await Quote.findOne({ _id: quote._id, companyId: A.companyId });
    doc!.lineItems[0].unitPriceExcludingTax = 500;
    await expect(doc!.save()).rejects.toThrow(/cannot have a price/);
  });

  it("keeps the structure when the quote is updated and duplicated", async () => {
    const quote = await createStructuredQuote();
    const { PATCH } = await import("@/app/api/quotes/[id]/route");
    const updated = await PATCH(
      request(`/api/quotes/${quote._id}`, "PATCH", { lineItems: [...structuredLines].reverse() }),
      params(quote._id)
    );
    expect(updated.status).toBe(200);
    const body = (await updated.json()).data;
    expect(body.lineItems.map((line: { number: string | null }) => line.number)).toEqual(["2.1", "2", null, "1.1.2", "1.1.1", "1.1", "1"]);

    const { POST } = await import("@/app/api/quotes/[id]/duplicate/route");
    const copy = (await (await POST(request(`/api/quotes/${quote._id}/duplicate`, "POST"), params(quote._id))).json()).data;
    expect(copy.lineItems.map((line: { kind: string; unit: string | null }) => [line.kind, line.unit])).toEqual(
      body.lineItems.map((line: { kind: string; unit: string | null }) => [line.kind, line.unit])
    );
    expect(copy.totalIncludingTax).toBe(body.totalIncludingTax);
  });
});

describe("structured quote → invoice", () => {
  it("copies every line in order with number, unit and kind; invoice totals equal the quote totals", async () => {
    const quote = await createStructuredQuote();
    await Quote.updateOne({ _id: quote._id, companyId: A.companyId }, { $set: { status: "accepted", signedStatus: "signed" } });

    const { POST } = await import("@/app/api/invoices/route");
    const response = await POST(request("/api/invoices", "POST", { quoteId: quote._id }));
    expect(response.status).toBe(201);
    const invoiceId = (await response.json()).data._id;

    const invoice = await Invoice.findOne({ _id: invoiceId, companyId: A.companyId }).lean<{
      lineItems: Array<{ kind: string; number: string | null; unit: string | null; level: number; name: string; quantity: number; totalExcludingTax: number }>;
      totalExcludingTax: number;
      totalVat: number;
      totalIncludingTax: number;
    }>();
    expect(invoice!.lineItems.map((line) => [line.kind, line.number, line.unit, line.level, line.name, line.quantity])).toEqual(
      quote.lineItems.map((line) => [line.kind, line.number, line.unit, line.level, line.name, line.quantity])
    );
    expect(invoice!.totalExcludingTax).toBe(quote.totalExcludingTax);
    expect(invoice!.totalVat).toBe(quote.totalVat);
    expect(invoice!.totalIncludingTax).toBe(quote.totalIncludingTax);

    const { PATCH } = await import("@/app/api/invoices/[id]/route");
    const edited = await PATCH(
      request(`/api/invoices/${invoiceId}`, "PATCH", { lineItems: invoice!.lineItems.map((line) => ({ ...line, unitPriceExcludingTax: 0, vatRate: 17 })) }),
      params(String(invoiceId))
    );
    // A quote-based invoice is issued and immutable: its structured lines cannot be edited.
    expect(edited.status).toBe(403);
    const after = await Invoice.findOne({ _id: invoiceId, companyId: A.companyId }).lean<{ lineItems: Array<{ kind: string; unit: string | null; quantity: number }> }>();
    expect(after!.lineItems.map((line) => [line.kind, line.unit, line.quantity])).toEqual(quote.lineItems.map((line) => [line.kind, line.unit, line.quantity]));
  });
});
