/**
 * M01/B5 (reporting): dashboards, financial dashboard, accountant portal, accountant exports,
 * company profile and expense supplier search only ever read the caller's company — with the
 * LEGACY_SCOPE_FALLBACK transition filter on AND off. Legacy records without companyId are
 * visible to their owner's company only in fallback mode, never to another company.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Client from "@/db/models/Client";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import Supplier from "@/db/models/Supplier";
import {
  getAccountantSalesInvoicePdfData,
  listAccountantPortalLookups,
  listAccountantSalesInvoices,
  updateAccountantSalesInvoiceProcessed,
} from "@/db/repository/accountant-portal";
import { buildAccountingRowsExport } from "@/db/repository/accountant-exports";
import { getCompanyProfileByUserId, updateCompanyProfileByUserId } from "@/db/repository/cprofile";
import { getDashboardFollowUps, getDashboardStats } from "@/db/repository/dashboard";
import { listExpenses } from "@/db/repository/expense";
import { getFinancialDashboardData } from "@/db/repository/financial-dashboard";
import { loadTenantScope } from "@/lib/company-scope";
import type { TenantScope } from "@/lib/tenant";
import {
  makeClient,
  makeCompany,
  makeCompanyProfile,
  makeExpense,
  makeInvoice,
  makeSupplier,
  makeUser,
  setCompanyOwner,
} from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const ORIGINAL_FALLBACK = process.env.LEGACY_SCOPE_FALLBACK;

type Seeded = {
  companyId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  clientName: string;
  supplierName: string;
  invoiceId: mongoose.Types.ObjectId;
  supplierId: mongoose.Types.ObjectId;
};

async function seedCompany(label: string): Promise<Seeded> {
  const company = await makeCompany({ name: `${label} Company` });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  await makeCompanyProfile({ ownerUserId: owner._id, companyId: company._id, companyName: `${label} Profile` });
  const client = await makeClient({ userId: owner._id, companyId: company._id, fullName: `${label} Client` });
  const supplier = await makeSupplier({ userId: owner._id, companyId: company._id, fullName: `${label} Supplier` });
  const invoice = await makeInvoice({ userId: owner._id, companyId: company._id, client, status: "issued", sequence: 1 });
  const expense = await makeExpense({ companyId: company._id, userId: owner._id, notes: `${label} expense` });
  await Expense.updateOne({ _id: expense._id }, { $set: { supplierId: supplier._id } });
  return {
    companyId: company._id,
    ownerId: owner._id,
    clientName: client.fullName,
    supplierName: supplier.fullName,
    invoiceId: invoice._id,
    supplierId: supplier._id,
  };
}

const YEAR_2026 = { kind: "year" as const, year: 2026 };

let alpha: Seeded;
let beta: Seeded;

beforeAll(async () => {
  await startMongo();
}, 120_000);

afterAll(async () => {
  if (ORIGINAL_FALLBACK === undefined) delete process.env.LEGACY_SCOPE_FALLBACK;
  else process.env.LEGACY_SCOPE_FALLBACK = ORIGINAL_FALLBACK;
  await stopMongo();
});

describe.each([
  ["fallback on", "true"],
  ["fallback off", "false"],
])("reporting read path (%s)", (_label, fallback) => {
  let alphaScope: TenantScope;
  let betaScope: TenantScope;

  beforeEach(async () => {
    process.env.LEGACY_SCOPE_FALLBACK = fallback;
    await clearDb();
    alpha = await seedCompany("Alpha");
    beta = await seedCompany("Beta");
    alphaScope = await loadTenantScope(alpha.companyId);
    betaScope = await loadTenantScope(beta.companyId);
  });

  it("dashboard stats count only the caller's company", async () => {
    const stats = await getDashboardStats(betaScope);
    expect(stats.totalClients).toBe(1);
    expect(stats.totalSuppliers).toBe(1);
    expect(stats.unpaidInvoices).toBe(1);
  });

  it("dashboard follow-ups never hydrate another company's client", async () => {
    // A Beta note that (maliciously) links to Alpha's client must not reveal Alpha's client name.
    const alphaClient = await Client.findOne({ companyId: alpha.companyId }).lean<{ _id: mongoose.Types.ObjectId }>();
    await mongoose.connection.collection("notes").insertOne({
      title: "Beta follow-up",
      description: "x",
      linkedType: "client",
      linkedId: alphaClient!._id,
      followUpDate: new Date("2026-12-10T00:00:00.000Z"),
      user: beta.ownerId,
      companyId: beta.companyId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const rows = await getDashboardFollowUps(betaScope);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(alpha.clientName);
  });

  it("financial dashboard revenue and payments are company-scoped", async () => {
    // A forged Beta payment that points at Alpha's invoice must not count as paid for Alpha.
    await Payment.create({
      userId: beta.ownerId,
      companyId: beta.companyId,
      invoiceId: alpha.invoiceId,
      stripePaymentId: `forged_${String(alpha.invoiceId)}`,
      amount: 1,
      currency: "eur",
      type: "full",
      status: "succeeded",
      method: "bank_transfer",
      source: "manual",
      paidAt: new Date("2026-11-20T00:00:00.000Z"),
    });

    const [alphaResult, betaResult] = await Promise.all([
      getFinancialDashboardData({ companyId: String(alpha.companyId), userId: String(alpha.ownerId), role: "administrator", period: YEAR_2026, allowFinancialDashboardAccess: true, companyWideAccess: true }),
      getFinancialDashboardData({ companyId: String(beta.companyId), userId: String(beta.ownerId), role: "administrator", period: YEAR_2026, allowFinancialDashboardAccess: true, companyWideAccess: true }),
    ]);
    expect(alphaResult.success && betaResult.success).toBe(true);
    if (!alphaResult.success || !betaResult.success) return;

    const alphaInvoice = await Invoice.findOne({ _id: alpha.invoiceId }).lean<{ totalIncludingTax: number }>();
    expect(alphaResult.data.metrics.unpaidSalesCount).toBe(1);
    // Fully unpaid: the forged Beta payment is ignored.
    expect(alphaResult.data.metrics.unpaidSalesTotalCents).toBe(Math.round(alphaInvoice!.totalIncludingTax));
    expect(betaResult.data.metrics.unpaidSalesCount).toBe(1);
  });

  it("accountant portal sales invoices list only the company's invoices and its own payments", async () => {
    const result = await listAccountantSalesInvoices({ companyId: String(beta.companyId), page: 1, limit: 50 });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.items.map((item) => item.id)).toEqual([String(beta.invoiceId)]);
    expect(JSON.stringify(result.data)).not.toContain(alpha.clientName);
  });

  it("accountant portal search with the overdue $or filter stays company-scoped", async () => {
    await Invoice.updateMany({}, { $set: { status: "overdue" } });
    const result = await listAccountantSalesInvoices({ companyId: String(beta.companyId), page: 1, limit: 50, status: "overdue", search: "FAC" });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.items.map((item) => item.id)).toEqual([String(beta.invoiceId)]);
  });

  it("accountant portal cannot open or mark another company's invoice", async () => {
    const pdf = await getAccountantSalesInvoicePdfData({ companyId: String(beta.companyId), invoiceId: String(alpha.invoiceId) });
    expect(pdf.success).toBe(false);
    if (!pdf.success) expect(pdf.status).toBe(404);

    const processed = await updateAccountantSalesInvoiceProcessed({ companyId: String(beta.companyId), invoiceId: String(alpha.invoiceId), processed: true });
    expect(processed.success).toBe(false);
    const alphaInvoice = await Invoice.findOne({ _id: alpha.invoiceId }).lean<{ accountantProcessed?: boolean }>();
    expect(Boolean(alphaInvoice?.accountantProcessed)).toBe(false);
  });

  it("accountant portal PDF data uses the company's own profile", async () => {
    const pdf = await getAccountantSalesInvoicePdfData({ companyId: String(beta.companyId), invoiceId: String(beta.invoiceId) });
    expect(pdf.success).toBe(true);
    if (pdf.success) expect(pdf.data.profile?.companyName).toBe("Beta Profile");
  });

  it("accountant portal lookups list only the company's suppliers", async () => {
    const result = await listAccountantPortalLookups({ companyId: String(beta.companyId) });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(JSON.stringify(result.data)).not.toContain(alpha.supplierName);
    expect(JSON.stringify(result.data)).toContain(beta.supplierName);
  });

  it("accountant exports contain only the company's sales", async () => {
    const result = await buildAccountingRowsExport({ companyId: String(beta.companyId), locale: "en", type: "sale", format: "csv" });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const csv = result.data.buffer.toString("utf8");
    expect(csv).toContain(beta.clientName);
    expect(csv).not.toContain(alpha.clientName);
  });

  it("company profile reads and updates are restricted to the caller's company", async () => {
    const read = await getCompanyProfileByUserId(betaScope, String(alpha.ownerId));
    expect(read.success).toBe(false);

    const update = await updateCompanyProfileByUserId(betaScope, String(alpha.ownerId), { companyName: "Hijacked" });
    expect(update.success).toBe(false);

    const own = await getCompanyProfileByUserId(alphaScope, String(alpha.ownerId));
    expect(own.success).toBe(true);
    expect((own.profile as { companyName?: string }).companyName).toBe("Alpha Profile");
  });

  it("expense supplier search never matches another company's supplier", async () => {
    // A Beta expense whose supplierId (wrongly) references Alpha's supplier.
    await makeExpense({ companyId: beta.companyId, userId: beta.ownerId, notes: "cross ref" }).then((expense) =>
      Expense.updateOne({ _id: expense._id }, { $set: { supplierId: alpha.supplierId } })
    );
    const options = { page: 1, limit: 20, search: alpha.supplierName, sortBy: "expenseDate", sortOrder: "desc" as const };

    const betaResult = await listExpenses({ companyId: String(beta.companyId), options });
    expect(betaResult.items).toHaveLength(0);

    const alphaResult = await listExpenses({ companyId: String(alpha.companyId), options });
    expect(alphaResult.items).toHaveLength(1);
  });

  it("legacy records without companyId are visible to the owner's company only in fallback mode", async () => {
    const legacy = await makeClient({ userId: alpha.ownerId, companyId: alpha.companyId, fullName: "Legacy Alpha Client" });
    await Client.collection.updateOne({ _id: legacy._id }, { $set: { companyId: null } });
    const legacySupplier = await makeSupplier({ userId: alpha.ownerId, companyId: alpha.companyId, fullName: "Legacy Alpha Supplier" });
    await Supplier.collection.updateOne({ _id: legacySupplier._id }, { $set: { companyId: null } });

    const alphaStats = await getDashboardStats(await loadTenantScope(alpha.companyId));
    const betaStats = await getDashboardStats(await loadTenantScope(beta.companyId));
    expect(alphaStats.totalClients).toBe(fallback === "true" ? 2 : 1);
    expect(betaStats.totalClients).toBe(1);

    const betaLookups = await listAccountantPortalLookups({ companyId: String(beta.companyId) });
    expect(JSON.stringify(betaLookups)).not.toContain("Legacy Alpha Supplier");
  });
});
