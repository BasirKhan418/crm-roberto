/**
 * Garage sector: quotes and invoices that carry a vehicle print a "Véhicule" box (plate, make / model, VIN, mileage,
 * first registration) and, under Total HT, the parts and labour amounts. Documents without a vehicle are unchanged.
 * The split reads the catalogue types of the document's own company only.
 */
import React from "react";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";

import { InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import { QuotePdfTemplate } from "@/lib/pdf/QuotePdfTemplate";
import { supplySplitFor } from "@/lib/vehicles/supply-split-server";
import { makeCatalogueItem, makeCompany, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

const line = (name: string, quantity: number, unit: number, extra: Record<string, unknown> = {}) => ({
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
  ...extra,
});

const lines = [line("Plaquettes de frein", 2, 11850), line("Main-d'œuvre", 1.5, 7000, { unit: "h" })];
const base = {
  invoiceNumber: "FAC-2026-010",
  quoteNumber: "DEV-2026-010",
  date: new Date("2026-12-01T00:00:00Z"),
  dueDate: new Date("2026-12-31T00:00:00Z"),
  status: "unpaid" as const,
  clientSnapshot: { fullName: "Jean Martin", email: "jean.martin@client.test" },
  lineItems: lines,
  totalExcludingTaxBeforeDiscount: 34200,
  totalDiscountExcludingTax: 0,
  totalExcludingTax: 34200,
  totalVat: 5814,
  totalIncludingTax: 40014,
  payments: [],
  validityDays: 30,
};
const vehicle = { plate: "AB-123-CD", make: "Renault", model: "Clio V", vin: "VF1RJA00A12345678", mileageKm: 46100, firstRegistration: new Date("2019-04-02T00:00:00Z") };
const company = { companyName: "Garage Martin SARL", vatNumber: "LU12345678", logoUrl: null };
const plain = (texts: string[]) => texts.join("\n").replace(/[  ]/g, " ");

async function invoiceText(extra: Record<string, unknown>) {
  const element = React.createElement(InvoicePdfTemplate, { invoice: { ...base, ...extra }, company, locale: "fr" } as never) as unknown as React.ReactElement<DocumentProps>;
  return plain(await extractPdfText(await renderToBuffer(element)));
}
async function quoteText(extra: Record<string, unknown>) {
  const element = React.createElement(QuotePdfTemplate, { quote: { ...base, ...extra }, company, locale: "fr" } as never) as unknown as React.ReactElement<DocumentProps>;
  return plain(await extractPdfText(await renderToBuffer(element)));
}

describe("vehicle on the PDF", () => {
  it("prints the vehicle box and the parts / labour split on an invoice and a quote", async () => {
    for (const text of [await invoiceText({ vehicleSnapshot: vehicle, supplySplit: { parts: 23700, labour: 10500, other: 0 } }), await quoteText({ vehicleSnapshot: vehicle, supplySplit: { parts: 23700, labour: 10500, other: 0 } })]) {
      expect(text).toContain("VÉHICULE");
      expect(text).toContain("IMMATRICULATION");
      expect(text).toContain("AB-123-CD");
      expect(text).toContain("Renault Clio V");
      expect(text).toContain("VF1RJA00A12345678");
      expect(text).toContain("46 100 km");
      expect(text).toContain("dont pièces HT");
      expect(text).toContain("237,00");
      expect(text).toContain("dont main-d'œuvre HT");
      expect(text).toContain("105,00");
      expect(text).not.toContain("dont autres HT");
    }
  });

  it("prints nothing of it for a document without a vehicle", async () => {
    for (const text of [await invoiceText({}), await quoteText({})]) {
      expect(text).not.toContain("IMMATRICULATION");
      expect(text).not.toContain("dont pièces HT");
    }
  });
});

describe("supplySplitFor", () => {
  beforeAll(startMongo);
  afterAll(stopMongo);
  beforeEach(clearDb);

  it("classifies catalogue lines of the document's company and ignores another company's items", async () => {
    const A = await makeCompany({ name: "Alpha" });
    const B = await makeCompany({ name: "Beta" });
    const userA = await makeUser({ companyId: A._id, role: "administrator" });
    const userB = await makeUser({ companyId: B._id, role: "administrator" });
    const pads = await makeCatalogueItem({ userId: userA._id, companyId: A._id, type: "product" });
    const labour = await makeCatalogueItem({ userId: userA._id, companyId: A._id, type: "service" });
    const foreign = await makeCatalogueItem({ userId: userB._id, companyId: B._id, type: "product" });
    const document = {
      companyId: A._id,
      vehicleId: new mongoose.Types.ObjectId(),
      lineItems: [
        { productId: pads._id, totalExcludingTax: 23700 },
        { productId: labour._id, totalExcludingTax: 10500 },
        { productId: foreign._id, totalExcludingTax: 999 },
      ],
    };
    expect(await supplySplitFor(document)).toEqual({ parts: 23700, labour: 10500, other: 999 });
    expect(await supplySplitFor({ ...document, vehicleId: null })).toBeNull();
  });
});
