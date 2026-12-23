/**
 * M03/B6: profitability aggregation on seeded-like data: per project / client / month totals, expenses linked
 * through the String Expense.projectId, cancelled invoices excluded, credit notes subtracted (M07/B7, user-approved edit), accepted quotes as the
 * estimated revenue of a project without invoices, labour hours × snapshot with hoursWithoutRate, period filter,
 * company isolation, rights (projectFinancials:view) and the cost-rate route.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import User from "@/db/models/User";
import { GET as projectRoute } from "@/app/api/projects/[id]/profitability/route";
import { GET as reportRoute } from "@/app/api/profitability/route";
import { PATCH as costRateRoute } from "@/app/api/settings/users/[id]/cost-rate/route";
import { GET as usersRoute } from "@/app/api/settings/users/route";
import TimeEntry from "@/db/models/TimeEntry";
import { labourCostCentsExpression } from "@/db/repository/profitability";
import { labourLineCost } from "@/lib/profitability/compute";
import { makeClient, makeExpense, makeInvoice, makeProject, makeQuote, makeTimeEntry, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let secretary: SessionUser;
const ctx: Record<string, string> = {};
const oid = (value: string) => new mongoose.Types.ObjectId(value);

async function addUser(tenant: Tenant, role: string, hourlyCostRate: number | null = null): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager", hourlyCostRate });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown>; items?: Array<Record<string, unknown>>; totals?: Record<string, unknown> };
}

async function linkInvoice(tenant: Tenant, client: { _id: mongoose.Types.ObjectId; fullName: string }, sequence: number, projectId: string, total: number, date: string, extra: Record<string, unknown> = {}) {
  const invoice = await makeInvoice({ userId: tenant.admin.id, companyId: tenant.companyId, client, sequence, status: "paid" });
  await Invoice.collection.updateOne({ _id: invoice._id }, { $set: { projectId: oid(projectId), totalExcludingTax: total * 100, date: new Date(date), ...extra } });
  return invoice;
}

async function linkQuote(tenant: Tenant, client: { _id: mongoose.Types.ObjectId; fullName: string }, sequence: number, projectId: string, total: number, date: string, status: "accepted" | "draft") {
  const quote = await makeQuote({ userId: tenant.admin.id, companyId: tenant.companyId, client, sequence, status });
  await Quote.collection.updateOne({ _id: quote._id }, { $set: { projectId: oid(projectId), totalExcludingTax: total * 100, date: new Date(date) } });
}

async function linkExpense(tenant: Tenant, projectId: string, cents: number, date: string, deleted = false) {
  const expense = await makeExpense({ companyId: tenant.companyId, userId: tenant.admin.id, amountExclVatCents: cents });
  await Expense.collection.updateOne({ _id: expense._id }, { $set: { projectId, expenseDate: new Date(date), deletedAt: deleted ? new Date() : null } });
}

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Profit");
  B = await seedTenant("Beta Profit");
  manager = await addUser(A, "manager", 60);
  secretary = await addUser(A, "secretary");
  const tech = await addUser(A, "standard_user", 45);
  const clientOne = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Client One" });
  const clientTwo = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Client Two" });
  const p1 = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientOne._id, number: "PRJ-P-1", name: "Kitchen", budgetAmountExclTax: 2000 });
  const p2 = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientTwo._id, number: "PRJ-P-2", name: "Roof" });
  const p3 = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientOne._id, number: "PRJ-P-3", name: "Idle" });
  Object.assign(ctx, { p1: String(p1._id), p2: String(p2._id), p3: String(p3._id), tech: tech.id });

  // P1: invoices 1000 (Nov) + 500 (Dec); a cancelled one is excluded; the credit note of 300 (Dec) is subtracted (M07/B7).
  await linkInvoice(A, clientOne, 1, ctx.p1, 1000, "2026-11-10T10:00:00.000Z");
  await linkInvoice(A, clientOne, 2, ctx.p1, 500, "2026-12-02T10:00:00.000Z");
  await linkInvoice(A, clientOne, 3, ctx.p1, 9999, "2026-12-03T10:00:00.000Z", { status: "cancelled" });
  await linkInvoice(A, clientOne, 4, ctx.p1, 300, "2026-12-04T10:00:00.000Z", { invoiceKind: "credit_note" });
  await linkQuote(A, clientOne, 1, ctx.p1, 7777, "2026-11-01T10:00:00.000Z", "accepted"); // ignored: P1 has invoices
  // P2: no invoice → accepted quote 800 is the estimated revenue; the draft quote is ignored.
  await linkQuote(A, clientTwo, 2, ctx.p2, 800, "2026-11-20T10:00:00.000Z", "accepted");
  await linkQuote(A, clientTwo, 3, ctx.p2, 5000, "2026-11-21T10:00:00.000Z", "draft");
  // Expenses through the String projectId: P1 200.00 (Nov) + a deleted one; P2 50.00 (Dec).
  await linkExpense(A, ctx.p1, 20000, "2026-11-15T00:00:00.000Z");
  await linkExpense(A, ctx.p1, 99900, "2026-11-16T00:00:00.000Z", true);
  await linkExpense(A, ctx.p2, 5000, "2026-12-01T00:00:00.000Z");
  // Labour: P1 tech 8 h @ 45 (Nov) + 3 h without rate (Dec); P2 manager 2 h @ 60 (Dec).
  await makeTimeEntry({ companyId: A.companyId, projectId: ctx.p1, userId: tech.id, date: "2026-11-20", hours: 8, costRateSnapshot: 45 });
  await makeTimeEntry({ companyId: A.companyId, projectId: ctx.p1, userId: secretary.id, date: "2026-12-01", hours: 3, costRateSnapshot: null });
  await makeTimeEntry({ companyId: A.companyId, projectId: ctx.p2, userId: manager.id, date: "2026-12-01", hours: 2, costRateSnapshot: 60 });

  // Beta data must never leak into Alpha's report.
  const betaClient = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Client" });
  const betaProject = await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: betaClient._id, number: "PRJ-B-1" });
  await linkInvoice(B, betaClient, 1, String(betaProject._id), 123456, "2026-11-10T10:00:00.000Z");
  await makeTimeEntry({ companyId: B.companyId, projectId: betaProject._id, userId: B.admin.id, date: "2026-11-20", hours: 10, costRateSnapshot: 99 });
  ctx.betaProject = String(betaProject._id);
  session.user = A.admin;
});

describe("GET /api/projects/[id]/profitability", () => {
  it("adds invoices (cancelled excluded, credit notes subtracted), labour per entry, String-linked expenses and budget use", async () => {
    const response = await projectRoute(request(`http://localhost/api/projects/${ctx.p1}/profitability`), params(ctx.p1));
    expect(response.status).toBe(200);
    const item = (await json(response)).item!;
    expect(item).toMatchObject({
      number: "PRJ-P-1",
      revenue: 1200,
      invoiced: true,
      labourHours: 11,
      hoursWithoutRate: 3,
      labourCost: 360,
      expenses: 200,
      materials: 0,
      purchases: 0,
      totalCost: 560,
      margin: 640,
      marginPct: 53.33,
      contractValue: 2000,
      estimatedCost: null,
      projectedMargin: null,
      budgetUsedPct: null,
      missingRates: true,
    });
    expect(item.byUser).toEqual(expect.arrayContaining([
      expect.objectContaining({ userId: ctx.tech, hours: 8, labourCost: 360, hoursWithoutRate: 0 }),
      expect.objectContaining({ userId: secretary.id, hours: 3, labourCost: 0, hoursWithoutRate: 3 }),
    ]));
  });

  it("without an invoice the accepted quote is the contract, not revenue (client list 23 Dec 2026 §5)", async () => {
    const item = (await json(await projectRoute(request(`http://localhost/api/projects/${ctx.p2}/profitability`), params(ctx.p2)))).item!;
    expect(item).toMatchObject({ revenue: 0, invoiced: false, contractValue: 800, labourCost: 120, expenses: 50, totalCost: 170, margin: null, marginPct: null, budgetUsedPct: null });
  });

  it("filters by period", async () => {
    const item = (await json(await projectRoute(request(`http://localhost/api/projects/${ctx.p1}/profitability?from=2026-12-01&to=2026-12-31`), params(ctx.p1)))).item!;
    expect(item).toMatchObject({ revenue: 200, labourHours: 3, labourCost: 0, expenses: 0 });
  });

  it("answers 403 without projectFinancials, 404 for another company's project, 400 on a bad range", async () => {
    session.user = secretary;
    expect((await projectRoute(request(`http://localhost/api/projects/${ctx.p1}/profitability`), params(ctx.p1))).status).toBe(403);
    session.user = A.technician;
    expect((await projectRoute(request(`http://localhost/api/projects/${ctx.p1}/profitability`), params(ctx.p1))).status).toBe(403);
    session.user = A.admin;
    expect((await projectRoute(request(`http://localhost/api/projects/${ctx.betaProject}/profitability`), params(ctx.betaProject))).status).toBe(404);
    expect((await projectRoute(request(`http://localhost/api/projects/x/profitability?from=2026-12-02&to=2026-12-01`), params(ctx.p1))).status).toBe(400);
  });
});

describe("cost budget (client list 23 Dec 2026 §5)", () => {
  it("projected margin and consumption use the cost budget, signed amendments only change the contract", async () => {
    await mongoose.connection.db!.collection("projects").updateOne({ _id: oid(ctx.p1) }, { $set: { "budget.estimatedCostExclTax": 1120 } });
    await mongoose.connection.db!.collection("amendments").insertOne({ companyId: oid(String(A.companyId)), projectId: oid(String(ctx.p1)), status: "accepted", deletedAt: null, totals: { netExclTax: 80000 } });
    const item = (await json(await projectRoute(request(`http://localhost/api/projects/${ctx.p1}/profitability`), params(ctx.p1)))).item!;
    expect(item).toMatchObject({ contractValue: 2800, amendmentsExclTax: 800, estimatedCost: 1120, projectedMargin: 1680, projectedMarginPct: 60, budgetUsedPct: 50, margin: 640 });
    const body = await json(await reportRoute(request("http://localhost/api/profitability?groupBy=project")));
    expect(body.totals).toMatchObject({ projectedMargin: 1680, projectedCount: 1, projectCount: 3, budgetUsedPct: null });
  });
});

describe("GET /api/profitability", () => {
  it("groups by project (every chantier of the period, sorted by number; report v3 C10) with company totals", async () => {
    const body = await json(await reportRoute(request("http://localhost/api/profitability?groupBy=project")));
    expect(body.groupBy).toBe("project");
    expect(body.items!.map((row) => row.number)).toEqual(["PRJ-P-1", "PRJ-P-2", "PRJ-P-3"]);
    expect(body.items![2]).toMatchObject({ label: "Idle", revenue: 0, totalCost: 0 });
    expect(body.items![0]).toMatchObject({ key: ctx.p1, label: "Kitchen", clientName: "Client One", revenue: 1200, contractValue: 2000 });
    expect(body.totals).toMatchObject({ revenue: 1200, contractValue: 2800, labourCost: 480, expenses: 250, totalCost: 730, margin: 470, hoursWithoutRate: 3, projectCount: 3 });
    expect(JSON.stringify(body)).not.toContain("123456");
  });

  it("shows a hand-made chantier's contract amount apart from what is invoiced and leaves cancelled ones out (report v3 C10)", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Client Three" });
    await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-P-4", name: "By hand", budgetAmountExclTax: 15000 });
    await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-P-5", name: "Dropped", status: "cancelled" } as never);
    const body = await json(await reportRoute(request("http://localhost/api/profitability?groupBy=project")));
    expect(body.items!.map((row) => row.number)).toEqual(["PRJ-P-1", "PRJ-P-2", "PRJ-P-3", "PRJ-P-4"]);
    expect(body.items![3]).toMatchObject({ label: "By hand", revenue: 0, contractValue: 15000, margin: null, totalCost: 0 });
  });

  it("groups by client", async () => {
    const body = await json(await reportRoute(request("http://localhost/api/profitability?groupBy=client")));
    const byLabel = Object.fromEntries(body.items!.map((row) => [row.label, row]));
    // Kitchen and Idle (no figures yet, still a chantier of this client).
    expect(byLabel["Client One"]).toMatchObject({ revenue: 1200, totalCost: 560, projectCount: 2, invoiced: true, contractValue: 2000 });
    expect(byLabel["Client Two"]).toMatchObject({ revenue: 0, totalCost: 170, projectCount: 1, invoiced: false, contractValue: 800 });
  });

  it("groups by month (Europe/Luxembourg) and filters the period", async () => {
    const body = await json(await reportRoute(request("http://localhost/api/profitability?groupBy=month")));
    expect(body.items!.map((row) => row.key)).toEqual(["2026-11", "2026-12"]);
    expect(body.items![0]).toMatchObject({ revenue: 1000, labourCost: 360, expenses: 200, contractValue: null });
    expect(body.items![1]).toMatchObject({ revenue: 200, labourCost: 120, expenses: 50, hoursWithoutRate: 3 });
    const december = await json(await reportRoute(request("http://localhost/api/profitability?groupBy=month&from=2026-12-01&to=2026-12-31")));
    expect(december.items!.map((row) => row.key)).toEqual(["2026-12"]);
    expect(december.range).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("answers 403 for roles without projectFinancials and 400 for an unknown groupBy", async () => {
    session.user = secretary;
    expect((await reportRoute(request("http://localhost/api/profitability"))).status).toBe(403);
    session.user = A.admin;
    expect((await reportRoute(request("http://localhost/api/profitability?groupBy=week"))).status).toBe(400);
  });
});

describe("labour cost rounding in the query (M03-D70)", () => {
  it("rounds each entry exactly like roundMoney(hours × rate), including half-cent ties and large rates", async () => {
    const hours = Array.from({ length: 96 }, (_, index) => (index + 1) * 0.25);
    const rates = [0.01, 0.02, 0.03, 0.05, 0.07, 10.01, 12.34, 33.33, 45.02, 45.05, 59.99, 66.67, 99.99, 123.45, 1234.56, 9999.99, 10000, 45, 60];
    const docs = rates.flatMap((rate) => hours.map((h) => ({ hours: h, costRateSnapshot: rate })));
    const rows = await mongoose.connection.db!.aggregate<{ hours: number; costRateSnapshot: number; cents: number }>([
      { $documents: docs },
      { $project: { hours: 1, costRateSnapshot: 1, cents: labourCostCentsExpression } },
    ]).toArray();
    expect(rows).toHaveLength(docs.length);
    const mismatches = rows.filter((row) => row.cents / 100 !== labourLineCost({ hours: row.hours, rate: row.costRateSnapshot }));
    expect(mismatches).toEqual([]);
    // Integer-stored rates (BSON int32) and missing rates.
    const others = await mongoose.connection.db!.aggregate<{ cents: number }>([
      { $documents: [{ hours: 7.5, costRateSnapshot: 45 }, { hours: 2, costRateSnapshot: null }, { hours: 2 }] },
      { $project: { cents: labourCostCentsExpression } },
    ]).toArray();
    expect(others.map((row) => row.cents)).toEqual([33750, 0, 0]);
  });

  it("the report and the project total equal the sum of each entry's rounded cost (ties 0.005 / 0.0025)", async () => {
    const tech = await addUser(A, "technician", null);
    const entries: Array<[number, number | null]> = [[0.25, 45.02], [0.75, 33.33], [1.25, 10.01], [0.25, 0.02], [0.25, 0.02], [7.75, 45.05], [3, null]];
    await TimeEntry.deleteMany({ companyId: A.companyId, projectId: oid(ctx.p2) });
    for (const [index, [entryHours, rate]] of entries.entries()) {
      await makeTimeEntry({ companyId: A.companyId, projectId: ctx.p2, userId: tech.id, date: `2026-11-${String(10 + index).padStart(2, "0")}`, hours: entryHours, costRateSnapshot: rate });
    }
    const expected = Math.round(entries.reduce((sum, [entryHours, rate]) => sum + labourLineCost({ hours: entryHours, rate }), 0) * 100) / 100;
    // 11.255 → 11.26, 24.9975 → 25.00, 12.5125 → 12.51, 0.005 → 0.01 (twice), 349.1375 → 349.14.
    expect(expected).toBe(397.93);

    const item = (await json(await projectRoute(request(`http://localhost/api/projects/${ctx.p2}/profitability`), params(ctx.p2)))).item!;
    expect(item).toMatchObject({ labourCost: expected, labourHours: 13.5, hoursWithoutRate: 3, missingRates: true });
    for (const groupBy of ["project", "client", "month"]) {
      const body = await json(await reportRoute(request(`http://localhost/api/profitability?groupBy=${groupBy}&from=2026-11-01&to=2026-11-30`)));
      const labour = body.items!.reduce((sum, row) => sum + Number(row.labourCost), 0);
      expect(Math.round(labour * 100) / 100, groupBy).toBe(Math.round((expected + 360) * 100) / 100);
    }
  });
});

describe("hourly cost rates", () => {
  it("lets settings:manage set a rate (audited) and shows it only to projectFinancials viewers", async () => {
    const response = await costRateRoute(request(`http://localhost/api/settings/users/${secretary.id}/cost-rate`, "PATCH", { hourlyCostRate: 38.5 }), params(secretary.id));
    expect(response.status).toBe(200);
    expect((await json(response)).item).toMatchObject({ _id: secretary.id, hourlyCostRate: 38.5 });
    expect(await User.findOne({ _id: secretary.id }).select("hourlyCostRate").lean()).toMatchObject({ hourlyCostRate: 38.5 });
    expect(await AuditLog.countDocuments({ entityType: "user", fieldName: "hourlyCostRate", entityId: secretary.id })).toBe(1);

    const adminUsers = (await json(await usersRoute())) as { users?: Array<Record<string, unknown>> };
    expect(adminUsers.users!.find((row) => row._id === secretary.id)).toMatchObject({ hourlyCostRate: 38.5 });

    session.user = manager;
    expect((await costRateRoute(request(`http://localhost/api/settings/users/${secretary.id}/cost-rate`, "PATCH", { hourlyCostRate: 1 }), params(secretary.id))).status).toBe(403);
  });

  it("validates the rate and refuses another company's user (404)", async () => {
    for (const hourlyCostRate of [-1, 10001, 12.345, "12"]) {
      expect((await costRateRoute(request(`http://localhost/api/settings/users/${secretary.id}/cost-rate`, "PATCH", { hourlyCostRate }), params(secretary.id))).status).toBe(400);
    }
    expect((await costRateRoute(request(`http://localhost/api/settings/users/${B.admin.id}/cost-rate`, "PATCH", { hourlyCostRate: 10 }), params(B.admin.id))).status).toBe(404);
    expect((await costRateRoute(request(`http://localhost/api/settings/users/${secretary.id}/cost-rate`, "PATCH", { hourlyCostRate: null }), params(secretary.id))).status).toBe(200);
  });
});
