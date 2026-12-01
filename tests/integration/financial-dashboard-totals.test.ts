/**
 * M03-D72 (KI-002): the financial dashboard's issued-invoice totals and unpaid sales are computed in one MongoDB
 * aggregation. They must equal the former algorithm (fetch every invoice of the period, round each total with
 * toCents, then subtract the succeeded payments of the unpaid ones), kept below as the reference.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import { getFinancialDashboardData } from "@/db/repository/financial-dashboard";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeClient, makeCompany, makeInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const YEAR_2026 = { kind: "year" as const, year: 2026 };
const ISSUED = ["unpaid", "partial_paid", "paid", "overdue"];
const UNPAID = ["unpaid", "partial_paid", "overdue"];

/** The former JS code (db/repository/financial-dashboard.ts before M03-D72). */
const toCents = (value: unknown) => Math.max(0, Math.round(Number(value) || 0));

async function referenceTotals(companyId: mongoose.Types.ObjectId) {
  const invoices = await Invoice.find({ companyId, status: { $in: ISSUED }, date: { $gte: new Date("2025-12-31T23:00:00Z"), $lt: new Date("2026-12-31T23:00:00Z") } })
    .select("_id totalExcludingTax totalVat totalIncludingTax status")
    .lean<Array<{ _id: mongoose.Types.ObjectId; totalExcludingTax?: number; totalVat?: number; totalIncludingTax?: number; status?: string }>>();
  const unpaid = invoices.filter((row) => UNPAID.includes(String(row.status || "")));
  const payments = await Payment.aggregate<{ _id: mongoose.Types.ObjectId; total: number }>([
    { $match: { companyId, invoiceId: { $in: unpaid.map((row) => row._id) }, status: "succeeded" } },
    { $group: { _id: "$invoiceId", total: { $sum: "$amount" } } },
  ]);
  const paid = new Map(payments.map((row) => [String(row._id), toCents(row.total)]));
  return {
    totalRevenueExclVatCents: invoices.reduce((sum, row) => sum + toCents(row.totalExcludingTax), 0),
    totalRevenueVatCents: invoices.reduce((sum, row) => sum + toCents(row.totalVat), 0),
    totalRevenueInclVatCents: invoices.reduce((sum, row) => sum + toCents(row.totalIncludingTax), 0),
    unpaidSalesCount: unpaid.length,
    unpaidSalesTotalCents: unpaid.reduce((sum, row) => sum + Math.max(0, toCents(row.totalIncludingTax) - (paid.get(String(row._id)) ?? 0)), 0),
  };
}

let seed = 11;
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};

async function seedCompany(label: string, invoiceCount: number) {
  const company = await makeCompany({ name: label });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id, fullName: `${label} client` });
  const statuses = ["unpaid", "partial_paid", "paid", "overdue", "draft"] as const;
  const amounts = [0, 0.5, 1.5, 2.49, 99.5, 1234.5, 100.4999, 5000, -3, null];
  const ids: mongoose.Types.ObjectId[] = [];
  for (let index = 0; index < invoiceCount; index += 1) {
    const status = statuses[Math.floor(random() * statuses.length)];
    const invoice = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: index + 1, status: "paid" });
    const pick = () => amounts[Math.floor(random() * amounts.length)] ?? (random() < 0.5 ? null : Math.round(random() * 1_000_000) / 100);
    // A few invoices fall outside 2026 or are drafts, so the period and status filters are exercised too.
    const date = random() < 0.15 ? new Date("2025-06-01T10:00:00Z") : new Date(Date.UTC(2026, Math.floor(random() * 12), 1 + Math.floor(random() * 27), 12));
    await Invoice.collection.updateOne(
      { _id: invoice._id },
      { $set: { status, date, totalExcludingTax: pick(), totalVat: pick(), totalIncludingTax: pick() ?? Math.round(random() * 500_000) / 100 } }
    );
    ids.push(invoice._id as mongoose.Types.ObjectId);
  }
  return { companyId: company._id as mongoose.Types.ObjectId, ownerId: owner._id as mongoose.Types.ObjectId, invoiceIds: ids };
}

async function addPayment(companyId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId, invoiceId: mongoose.Types.ObjectId, amount: number, status: "succeeded" | "failed") {
  await Payment.create({
    userId,
    companyId,
    invoiceId,
    stripePaymentId: `pay_${new mongoose.Types.ObjectId()}`,
    amount,
    currency: "eur",
    type: "deposit",
    status,
    method: "bank_transfer",
    source: "manual",
    paidAt: new Date("2026-06-01T00:00:00.000Z"),
  });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(clearDb);

describe("financial dashboard invoice totals (M03-D72)", () => {
  it("equal the former per-invoice algorithm on random data (ties, nulls, negatives, partial/over/failed/foreign payments)", async () => {
    const alpha = await seedCompany("Alpha totals", 60);
    const beta = await seedCompany("Beta totals", 10);
    for (const invoiceId of alpha.invoiceIds) {
      const roll = random();
      if (roll < 0.3) await addPayment(alpha.companyId, alpha.ownerId, invoiceId, Math.round(random() * 300_000) / 100, "succeeded");
      if (roll < 0.15) await addPayment(alpha.companyId, alpha.ownerId, invoiceId, 0.5, "succeeded");
      if (roll > 0.8) await addPayment(alpha.companyId, alpha.ownerId, invoiceId, 999_999, "succeeded"); // over-payment → 0 outstanding
      if (roll > 0.6 && roll < 0.7) await addPayment(alpha.companyId, alpha.ownerId, invoiceId, 50, "failed");
      if (roll > 0.9) await addPayment(beta.companyId, beta.ownerId, invoiceId, 40, "succeeded"); // another company's forged payment
    }

    const result = await getFinancialDashboardData({ companyId: String(alpha.companyId), userId: String(alpha.ownerId), role: "administrator", period: YEAR_2026, allowFinancialDashboardAccess: true, companyWideAccess: true });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const expected = await referenceTotals(alpha.companyId);
    expect(expected.unpaidSalesCount).toBeGreaterThan(10);
    expect(result.data.metrics).toMatchObject(expected);
    expect(result.data.metrics.collectedVatCents).toBe(expected.totalRevenueVatCents);
  });

  it("uses the {companyId, date} index for the period query", async () => {
    const alpha = await seedCompany("Alpha index", 3);
    await expectIndexUsed(Invoice, { companyId: alpha.companyId, status: { $in: ISSUED }, date: { $gte: new Date("2026-01-01"), $lt: new Date("2027-01-01") } });
  });
});
