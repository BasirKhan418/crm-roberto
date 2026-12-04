/**
 * M10/B2: the runtime index helper never DROPS an index (only scripts/migrations/20261206-finalize-company-scope.ts
 * drops the old numbering indexes, with a report for --rollback): an index that the schema no longer declares stays.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Invoice from "@/db/models/Invoice";
import { ensureInvoiceIndexes } from "@/db/repository/ensureInvoiceIndexes";
import { startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(async () => {
  await startMongo();
  await Invoice.init();
}, 120_000);
afterAll(stopMongo);

describe("ensureInvoiceIndexes", () => {
  it("creates the declared indexes and keeps an undeclared legacy index", async () => {
    const collection = mongoose.connection.db!.collection("invoices");
    await collection.createIndex({ userId: 1, invoiceNumber: 1 }, { unique: true, name: "unique_user_invoice_number" });
    await collection.dropIndex("unique_company_invoice_number_v2");

    await ensureInvoiceIndexes();

    const names = (await collection.indexes()).map((index) => index.name);
    expect(names).toContain("unique_user_invoice_number");
    expect(names).toContain("unique_company_invoice_number_v2");
  });
});
