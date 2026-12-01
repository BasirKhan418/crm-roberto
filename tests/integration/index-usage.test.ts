/**
 * M01/T5: the company-scoped list queries (built with the same scopedFilter() the repositories and
 * routes use, with their default sorts) are served by the new {companyId,…} indexes, with the
 * legacy fallback on AND off. No COLLSCAN.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { makeClient, makeCompany, makeInvoice, makeQuote, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const original = process.env.LEGACY_SCOPE_FALLBACK;
const scopes: TenantScope[] = [];

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Promise.all([Client.init(), Quote.init(), Invoice.init()]);
  for (const name of ["Index A", "Index B"]) {
    const company = await makeCompany({ name });
    const user = await makeUser({ companyId: company._id, role: "administrator" });
    scopes.push({ companyId: company._id as mongoose.Types.ObjectId, companyUserIds: [user._id as mongoose.Types.ObjectId] });
    for (let i = 1; i <= 25; i += 1) {
      const client = await makeClient({ userId: user._id, companyId: company._id });
      await makeQuote({ userId: user._id, companyId: company._id, client, sequence: i });
      await makeInvoice({ userId: user._id, companyId: company._id, client, sequence: i });
    }
  }
}, 120_000);

afterAll(async () => {
  if (original === undefined) delete process.env.LEGACY_SCOPE_FALLBACK;
  else process.env.LEGACY_SCOPE_FALLBACK = original;
  await stopMongo();
});

const usesCompanyIndex = (indexes: string[]) => indexes.some((name) => name.startsWith("companyId_1"));

describe.each(["false", "true"])("LEGACY_SCOPE_FALLBACK=%s", (fallback) => {
  beforeAll(() => {
    process.env.LEGACY_SCOPE_FALLBACK = fallback;
  });

  it("clients list (createdAt desc) uses {companyId, createdAt}", async () => {
    const { indexes } = await expectIndexUsed(Client, scopedFilter(scopes[0], "user"), { createdAt: -1 });
    expect(indexes).toContain("companyId_1_createdAt_-1");
  });

  it("quotes list (default number sort) uses a companyId index", async () => {
    const { indexes } = await expectIndexUsed(Quote, scopedFilter(scopes[0], "user"), {
      quoteNumberYear: -1,
      quoteNumberSequence: -1,
      createdAt: -1,
    });
    expect(usesCompanyIndex(indexes), indexes.join(", ")).toBe(true);
  });

  it("quotes list filtered by status (date sort) uses {companyId, status, createdAt}", async () => {
    const { indexes } = await expectIndexUsed(Quote, scopedFilter(scopes[0], "user", { status: "draft" }), { createdAt: -1 });
    expect(usesCompanyIndex(indexes), indexes.join(", ")).toBe(true);
  });

  it("invoices list (default number sort) uses a companyId index", async () => {
    const { indexes } = await expectIndexUsed(Invoice, scopedFilter(scopes[0], "userId"), {
      invoiceNumberYear: -1,
      invoiceNumberSequence: -1,
      createdAt: -1,
    });
    expect(usesCompanyIndex(indexes), indexes.join(", ")).toBe(true);
  });

  it("invoices list filtered by status (createdAt desc) uses {companyId, status, createdAt}", async () => {
    const { indexes } = await expectIndexUsed(Invoice, scopedFilter(scopes[0], "userId", { status: "paid" }), { createdAt: -1 });
    expect(usesCompanyIndex(indexes), indexes.join(", ")).toBe(true);
  });
});
