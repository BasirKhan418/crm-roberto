/**
 * Deploy of v1.0.0 on a database with backfill orphans: legacy invoices without a company that share a number block
 * the non-partial unique_company_invoice_number_v2. The runtime index helper must not fail the invoice API on that
 * duplicate-key error: it warns, builds every other declared index and keeps the per-user numbering unique.
 * (Own file: ensureInvoiceIndexes caches its promise per module instance.)
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import { ensureInvoiceIndexes } from "@/db/repository/ensureInvoiceIndexes";
import { startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(async () => {
  await startMongo();
  await Invoice.init();
}, 120_000);
afterAll(stopMongo);

describe("ensureInvoiceIndexes with orphan invoices sharing a number", () => {
  it("resolves with a warning, builds the other indexes and keeps the per-user unique", async () => {
    const collection = mongoose.connection.db!.collection("invoices");
    await collection.dropIndex("unique_company_invoice_number_v2");
    await collection.dropIndex("invoice_project_timeline");
    await collection.createIndex({ userId: 1, invoiceNumber: 1 }, { unique: true, name: "unique_user_invoice_number" });
    // Two orphans (no companyId) of two different legacy users, same number: raw inserts, the model requires companyId.
    await collection.insertMany([
      { userId: new mongoose.Types.ObjectId(), invoiceNumber: "FAC-2026-001" },
      { userId: new mongoose.Types.ObjectId(), invoiceNumber: "FAC-2026-001" },
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(ensureInvoiceIndexes()).resolves.toBeUndefined();

    const names = (await collection.indexes()).map((index) => index.name);
    expect(names).not.toContain("unique_company_invoice_number_v2");
    expect(names).toContain("invoice_project_timeline");
    expect(names).toContain("unique_user_invoice_number");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[ensureInvoiceIndexes]"), expect.anything());
    warn.mockRestore();
  });
});
