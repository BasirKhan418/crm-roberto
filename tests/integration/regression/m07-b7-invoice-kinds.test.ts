/**
 * M07/B7: existing invoice features stay correct with the new kinds. Dataset (one company, cents): standard FAC-2026-001
 * 1,000.00 HT unpaid · advance FAC-2026-002 3,000.00 HT paid · progress FAC-2026-003 2,800.00 HT unpaid · credit note
 * AV-2026-001 200.00 HT on the progress invoice. Net revenue = 6,600.00 HT / 1,122.00 VAT / 7,722.00 TTC.
 * Credit notes count NEGATIVE everywhere (dashboards, KPIs, profitability, accountant portal and exports, ledger) and
 * never get reminders, overdue counts or recurrence.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import ReminderLog from "@/db/models/ReminderLog";
import { listAccountantSalesInvoices } from "@/db/repository/accountant-portal";
import { buildGeneralLedgerRows, buildVatSummaryRows, loadRawAccountingRows } from "@/db/repository/accountant-exports";
import { getDashboardStats } from "@/db/repository/dashboard";
import { getFinancialDashboardData } from "@/db/repository/financial-dashboard";
import { getProjectProfitability } from "@/db/repository/profitability";
import { runReminderPass } from "@/lib/cron/reminder-pass";
import { runRecurrencePass } from "@/lib/cron/recurrence-pass";
import { loadTenantScope } from "@/lib/company-scope";
import { makeClient, makeCompany, makeInvoice, makeProject, makeProjectInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };
vi.mock("@/lib/cron/redis-lock", () => ({ acquireLock: async () => true, releaseLock: async () => undefined }));
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const { GET: kpisGET } = await import("@/app/api/invoices/kpis/route");
const { POST: recurrencePOST } = await import("@/app/api/invoices/[id]/recurrence/route");

const D = (day: string) => new Date(`2026-06-${day}T10:00:00.000Z`);
let W: {
  companyId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  standard: mongoose.Types.ObjectId;
  advance: mongoose.Types.ObjectId;
  progress: mongoose.Types.ObjectId;
  credit: mongoose.Types.ObjectId;
};

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  const company = await makeCompany({ name: "B7 Bâtiment" });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id, fullName: "B7 client" });
  const project = await makeProject({ companyId: company._id, createdBy: owner._id, clientId: client._id, number: "PRJ-2026-071", status: "in_progress" });
  const standard = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 1 });
  await Invoice.collection.updateOne(
    { _id: standard._id },
    { $set: { projectId: project._id, date: D("10"), dueDate: D("20"), totalExcludingTax: 100000, totalVat: 17000, totalIncludingTax: 117000, invoiceKind: "standard" } }
  );
  const common = { userId: owner._id, companyId: company._id, projectId: project._id, client };
  const advance = await makeProjectInvoice({ ...common, invoiceKind: "advance", invoiceNumber: "FAC-2026-002", sequence: 2, date: D("11"), totalExcludingTax: 300000, totalVat: 51000, status: "paid" });
  const progress = await makeProjectInvoice({
    ...common,
    invoiceKind: "progress",
    invoiceNumber: "FAC-2026-003",
    sequence: 3,
    date: D("12"),
    totalExcludingTax: 280000,
    totalVat: 47600,
    progressLines: [{ workItemId: new mongoose.Types.ObjectId(), contractQuantity: 100, unitPriceExclTax: 10000, vatRate: 17, previousQuantity: 0, cumulativeQuantity: 40, thisQuantity: 40, cumulativePercent: 40, thisAmountExclTax: 400000 }],
    advanceRecovery: { amountExclTax: 120000, vatByRate: [{ vatRate: 17, amountExclTax: 120000, vatAmount: 20400 }] },
  });
  const credit = await makeProjectInvoice({ ...common, invoiceKind: "credit_note", invoiceNumber: "AV-2026-001", date: D("13"), totalExcludingTax: 20000, totalVat: 3400, creditNoteOfInvoiceId: progress._id, creditNoteReason: "2 m² not done" });
  W = { companyId: company._id, ownerId: owner._id, projectId: project._id, standard: standard._id, advance: advance._id, progress: progress._id, credit: credit._id };
  session.user = { id: String(owner._id), name: "Owner", email: "owner@b7.test", role: "administrator", companyId: String(company._id) };
});

describe("financial dashboard and dashboard counts", () => {
  it("revenue totals are net of credit notes; unpaid sales never include a credit note", async () => {
    const result = await getFinancialDashboardData({ companyId: String(W.companyId), userId: String(W.ownerId), role: "administrator", period: { kind: "year", year: 2026 }, allowFinancialDashboardAccess: true, companyWideAccess: true });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.metrics).toMatchObject({
      totalRevenueExclVatCents: 660000,
      totalRevenueVatCents: 112200,
      totalRevenueInclVatCents: 772200,
      unpaidSalesCount: 2,
      unpaidSalesTotalCents: 117000 + 327600,
    });
    const june = result.data.charts.monthlyTrend.find((point) => point.key === "2026-06");
    expect(june).toMatchObject({ revenueExclVatCents: 660000, revenueVatCents: 112200 });
  });

  it("overdue / unpaid counts exclude a credit note even if its status were corrupted to unpaid", async () => {
    await Invoice.collection.updateOne({ _id: W.credit }, { $set: { status: "unpaid" } });
    const stats = await getDashboardStats(await loadTenantScope(W.companyId));
    expect(stats.overdueInvoices).toBe(2);
    expect(stats.unpaidInvoices).toBe(2);
  });
});

describe("GET /api/invoices/kpis", () => {
  it("counts invoices only and nets the amounts", async () => {
    const response = await kpisGET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, { count?: number; totalTTC: number; totalHT?: number; totalVat?: number }> };
    expect(body.data.all).toMatchObject({ count: 3, totalTTC: 772200 });
    expect(body.data.paid).toMatchObject({ count: 1, totalTTC: 351000 });
    expect(body.data.totals).toEqual({ totalHT: 660000, totalVat: 112200, totalTTC: 772200 });
    expect(body.data.overdue.count).toBe(2);
  });
});

describe("reminders and recurrence", () => {
  it("the reminder pass never selects a credit note (even unpaid with a due reminder)", async () => {
    await Invoice.collection.updateOne(
      { _id: W.credit },
      { $set: { status: "unpaid", dueDate: D("01"), reminderState: { level: 0, nextScheduledAt: D("02"), isPaused: false, lastSentAt: null } } }
    );
    const before = await Invoice.findOne({ _id: W.credit, companyId: W.companyId }).lean<{ reminderState: unknown; paymentToken: unknown }>();
    await runReminderPass();
    const after = await Invoice.findOne({ _id: W.credit, companyId: W.companyId }).lean<{ reminderState: unknown; paymentToken: unknown }>();
    expect(after!.reminderState).toEqual(before!.reminderState);
    expect(after!.paymentToken).toBeNull();
    expect(await ReminderLog.countDocuments({ invoiceId: W.credit })).toBe(0);
  });

  it("recurrence can only be enabled on a standard invoice (400 otherwise) and the pass ignores the other kinds", async () => {
    const body = JSON.stringify({ frequency: "monthly", nextOccurrenceAt: "2027-01-15T00:00:00.000Z" });
    for (const id of [W.advance, W.progress, W.credit]) {
      const response = await recurrencePOST(new NextRequest(`http://localhost/api/invoices/${id}/recurrence`, { method: "POST", body }), { params: Promise.resolve({ id: String(id) }) });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { message: string }).message).toBe("__i18n__:billing.recurrenceStandardOnly");
    }
    const ok = await recurrencePOST(new NextRequest(`http://localhost/api/invoices/${W.standard}/recurrence`, { method: "POST", body }), { params: Promise.resolve({ id: String(W.standard) }) });
    expect(ok.status).toBe(200);

    // A non-standard invoice with an active recurrence (corrupt data) is never duplicated.
    await Invoice.collection.updateOne({ _id: W.progress }, { $set: { recurrence: { isActive: true, frequency: "monthly", nextOccurrenceAt: D("01"), stoppedAt: null } } });
    const countBefore = await Invoice.countDocuments({ companyId: W.companyId });
    const totals = await runRecurrencePass();
    expect(totals.generated).toBe(0);
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(countBefore);
  });
});

describe("profitability", () => {
  it("project revenue subtracts credit notes (M03-D40, M07/B7)", async () => {
    const profitability = await getProjectProfitability({ companyId: W.companyId, access: { userId: String(W.ownerId), role: "administrator", canManage: true }, id: String(W.projectId) });
    // Invoice totals are cents; profitability reports euros (report v3 C10).
    expect(profitability?.revenue).toBe(6600);
    expect(profitability?.revenueEstimated).toBe(false);
  });
});

describe("accountant portal and exports", () => {
  it("sales list: kind badges, credit note negative, linked to its invoice, nothing to collect", async () => {
    const result = await listAccountantSalesInvoices({ companyId: String(W.companyId), page: 1, limit: 20, sortBy: "invoiceNumber", sortOrder: "asc" });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const byNumber = Object.fromEntries(result.data.items.map((item) => [item.invoiceNumber, item]));
    expect(byNumber["AV-2026-001"]).toMatchObject({
      invoiceKind: "credit_note",
      creditNoteOfInvoiceId: String(W.progress),
      creditNoteOfInvoiceNumber: "FAC-2026-003",
      totalExcludingTaxCents: -20000,
      totalVatCents: -3400,
      totalIncludingTaxCents: -23400,
      amountRemainingCents: 0,
    });
    expect(byNumber["FAC-2026-002"]).toMatchObject({ invoiceKind: "advance", totalExcludingTaxCents: 300000, creditNoteOfInvoiceId: null, creditNoteOfInvoiceNumber: null });
    expect(byNumber["FAC-2026-003"]).toMatchObject({ invoiceKind: "progress", totalIncludingTaxCents: 327600 });
    expect(byNumber["FAC-2026-001"].invoiceKind).toBe("standard");
  });

  it("accounting rows, VAT summary and general ledger: credit notes negative / reversed", async () => {
    const raw = await loadRawAccountingRows({ companyId: String(W.companyId), locale: "en", type: "sale" });
    expect(raw.success).toBe(true);
    if (!raw.success) return;
    const credit = raw.data.find((row) => row.reference === "AV-2026-001")!;
    expect([credit.excludingVatCents, credit.vatCents, credit.includingVatCents]).toEqual([-20000, -3400, -23400]);
    expect(raw.data.reduce((sum, row) => sum + row.excludingVatCents, 0)).toBe(660000);
    expect(raw.data.reduce((sum, row) => sum + row.vatCents, 0)).toBe(112200);

    const summary = buildVatSummaryRows(raw.data, "en");
    expect(summary[0]).toMatchObject({ entryCount: 4 });
    expect(summary[0].vat).toMatch(/1[ ,. ]?122[.,]00/);

    const ledger = buildGeneralLedgerRows(raw.data, "en").filter((row) => row.reference === "AV-2026-001");
    expect(ledger.map((row) => [row.accountCode, row.debitCents, row.creditCents])).toEqual([
      ["411", 0, 23400],
      ["706", 20000, 0],
      ["44571", 3400, 0],
    ]);
    const all = buildGeneralLedgerRows(raw.data, "en");
    expect(all.reduce((sum, row) => sum + row.debitCents, 0)).toBe(all.reduce((sum, row) => sum + row.creditCents, 0));
  });
});
