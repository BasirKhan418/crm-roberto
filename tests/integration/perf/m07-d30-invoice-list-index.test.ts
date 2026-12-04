/**
 * M07-D30: GET /api/invoices default sort (invoiceNumberYear desc, invoiceNumberSequence desc, createdAt desc) is served
 * by {companyId, invoiceNumberYear, invoiceNumberSequence, createdAt} with no blocking SORT stage (the M07 perf run stalled on it: every request sorted all
 * of the company's invoices, incl. large project invoices, in memory).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Invoice from "@/db/models/Invoice";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { makeClient, makeCompany, makeInvoice, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const original = process.env.LEGACY_SCOPE_FALLBACK;
let scope: TenantScope;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Invoice.init();
  const company = await makeCompany({ name: "D30 list" });
  const user = await makeUser({ companyId: company._id, role: "administrator" });
  scope = { companyId: company._id as mongoose.Types.ObjectId, companyUserIds: [user._id as mongoose.Types.ObjectId] };
  for (let i = 1; i <= 30; i += 1) {
    const client = await makeClient({ userId: user._id, companyId: company._id });
    await makeInvoice({ userId: user._id, companyId: company._id, client, sequence: i });
  }
}, 120_000);

afterAll(async () => {
  if (original === undefined) delete process.env.LEGACY_SCOPE_FALLBACK;
  else process.env.LEGACY_SCOPE_FALLBACK = original;
  await stopMongo();
});

describe("M07-D30 invoice list default sort", () => {
  it("uses {companyId, invoiceNumberYear, invoiceNumberSequence, createdAt} without a SORT stage (company scope)", async () => {
    process.env.LEGACY_SCOPE_FALLBACK = "false";
    const { indexes, stages } = await expectIndexUsed(Invoice, scopedFilter(scope, "userId"), { invoiceNumberYear: -1, invoiceNumberSequence: -1, createdAt: -1 });
    expect(indexes).toContain("companyId_1_invoiceNumberYear_-1_invoiceNumberSequence_-1_createdAt_-1");
    expect(stages).not.toContain("SORT");
  });
});
