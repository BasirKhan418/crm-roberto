/**
 * M08/B2 (T2): db/repository/construction-dashboard.ts on the golden dataset of M08 §5 (seeded with the lead's
 * seedM08Golden(), factories only) for one company, and a copy for a SECOND company with different numbers plus
 * cross-tenant traps (the other company's invoice / payment / progress / assignment / absence pointing at the golden
 * project, work item, invoice and users). Expected values are §5 in integer cents (M08-D2).
 * Covers: default, status=all, supervisorId=S2, December period, field staff without money (recursive key scan),
 * isolation, a constant number of queries (≤ 14; ≤ 17 from 20 projects on, M08-D22; +1 for the chantier steps, v3 C3) whatever the project count, the indexes of the hot queries and
 * the > 2,000 projects guard.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Project from "@/db/models/Project";
import ProgressEntry from "@/db/models/ProgressEntry";
import WorkItem from "@/db/models/WorkItem";
import {
  DashboardError,
  dashboardProjectMatch,
  PROGRESS_CHUNKS,
  getConstructionDashboard,
  progressMatch,
  resolveDashboardClock,
  stripDashboardMoney,
  type ConstructionDashboardData,
} from "@/db/repository/construction-dashboard";
import Payment from "@/db/models/Payment";
import { loadTenantScope } from "@/lib/company-scope";
import { DASHBOARD_MONEY_KEYS } from "@/lib/construction/dashboard-types";
import { createI18nKey } from "@/lib/i18n/messages";
import { accessibleProjectIds } from "@/lib/projects/access";
import { seedM08Golden, type M08GoldenIds } from "@/scripts/seed-m08-golden";
import {
  makeAbsence,
  makeAssignment,
  makeClient,
  makeCompany,
  makeProgressEntry,
  makeProject,
  makeProjectInvoice,
  makeUser,
  makeWorkItem,
} from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { constructionDashboardQuerySchema } from "@/validators/construction-dashboard.schema";

const ASOF = "2026-12-15T12:00:00.000Z";
let G: M08GoldenIds;
let other: { companyId: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; adminId: mongoose.Types.ObjectId };

function query(raw: Record<string, string> = {}) {
  return constructionDashboardQuerySchema({ allowAsOf: true }).parse({ period: "year", year: "2026", asOf: ASOF, ...raw });
}

async function dashboard(companyId: string | mongoose.Types.ObjectId, raw: Record<string, string> = {}, options: { includeFinancials?: boolean; projectIds?: mongoose.Types.ObjectId[] | null } = {}) {
  const q = query(raw);
  return getConstructionDashboard({
    companyId,
    tenant: await loadTenantScope(companyId),
    query: q,
    includeFinancials: options.includeFinancials ?? true,
    clock: resolveDashboardClock(q, new Date("2027-03-01T00:00:00.000Z")),
    projectIds: options.projectIds ?? null,
  });
}

function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keysDeep(item, out));
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      out.add(key);
      keysDeep(child, out);
    }
  }
  return out;
}

/** Counts the database commands the repository sends (mongoose debug hook). */
async function countQueries<T>(work: () => Promise<T>): Promise<{ result: T; count: number; calls: string[] }> {
  const calls: string[] = [];
  mongoose.set("debug", (collection: string, method: string) => {
    calls.push(`${collection}.${method}`);
  });
  try {
    const result = await work();
    return { result, count: calls.length, calls };
  } finally {
    mongoose.set("debug", false);
  }
}

async function seedOtherCompany() {
  const company = await makeCompany({ name: "Other Constructions", featureFlags: { construction: true } });
  const admin = await makeUser({ companyId: company._id, role: "administrator" });
  const worker = await makeUser({ companyId: company._id, role: "technician" });
  const client = await makeClient({ userId: admin._id, companyId: company._id, fullName: "Other client" });
  const project = await makeProject({
    companyId: company._id,
    createdBy: admin._id,
    clientId: client._id,
    number: "PRJ-2026-801", // same number as the golden P1, other company
    name: "Résidence Les Tilleuls (other)",
    status: "in_progress",
    supervisorId: admin._id,
    startDate: new Date("2026-11-01T00:00:00.000Z"),
    endDate: new Date("2026-12-31T00:00:00.000Z"),
  });
  const wi = await makeWorkItem({ companyId: company._id, projectId: project._id, order: 1, description: "Other", contractQuantity: 10, unitPriceExcludingTax: 70000, completedQuantity: 0 });
  await makeProgressEntry({ companyId: company._id, projectId: project._id, workItemId: wi._id, recordedBy: worker._id, inputValue: 3, cumulativeQuantity: 3, cumulativePercent: 30, recordedAt: new Date("2026-12-01T10:00:00.000Z") });
  const invoice = await makeProjectInvoice({ userId: admin._id, companyId: company._id, projectId: project._id, client, invoiceKind: "progress", invoiceNumber: "FAC-2026-901", sequence: 901, date: new Date("2026-12-02T10:00:00.000Z"), totalExcludingTax: 100000, totalVat: 17000, progressLines: [{ workItemId: wi._id, number: "1", description: "Other", unit: "u", contractQuantity: 10, unitPriceExclTax: 70000, vatRate: 17, previousQuantity: 0, cumulativeQuantity: 1.4286, thisQuantity: 1.4286, cumulativePercent: 14.29, thisAmountExclTax: 100000 }] });
  await Payment.create({ userId: admin._id, companyId: company._id, invoiceId: invoice._id, stripePaymentId: "manual_other_1", amount: 117000, currency: "eur", type: "deposit", status: "succeeded", method: "bank_transfer", source: "manual", paidAt: new Date("2026-12-03T10:00:00.000Z") });
  await makeAssignment({ companyId: company._id, projectId: project._id, userId: worker._id, createdBy: admin._id, startDate: "2026-11-01", endDate: "2026-12-31" });

  // Traps: records of THIS company pointing at the golden company's ids must never count for the golden company.
  const g = (id: string) => new mongoose.Types.ObjectId(id);
  await makeProjectInvoice({ userId: admin._id, companyId: company._id, projectId: g(G.projects.p1.id), client, invoiceKind: "standard", invoiceNumber: "FAC-2026-902", sequence: 902, date: new Date("2026-12-01T10:00:00.000Z"), totalExcludingTax: 999900, totalVat: 0 });
  await makeProjectInvoice({ userId: admin._id, companyId: company._id, projectId: g(G.projects.p1.id), client, invoiceKind: "credit_note", invoiceNumber: "AV-TRAP-1", date: new Date("2026-12-01T10:00:00.000Z"), totalExcludingTax: 5000, totalVat: 0, creditNoteOfInvoiceId: g(G.invoices.progress) });
  await Payment.create({ userId: admin._id, companyId: company._id, invoiceId: g(G.invoices.progress), stripePaymentId: "manual_trap_1", amount: 77700, currency: "eur", type: "deposit", status: "succeeded", method: "bank_transfer", source: "manual", paidAt: new Date("2026-12-03T10:00:00.000Z") });
  await makeProgressEntry({ companyId: company._id, projectId: g(G.projects.p1.id), workItemId: g(G.workItems.w3), recordedBy: worker._id, inputValue: 1, cumulativeQuantity: 1, cumulativePercent: 100, recordedAt: new Date("2026-12-10T10:00:00.000Z") });
  await makeAssignment({ companyId: company._id, projectId: g(G.projects.p2.id), userId: worker._id, createdBy: admin._id, startDate: "2026-12-01", endDate: "2026-12-31" });
  await makeAbsence({ companyId: company._id, userId: g(G.users.e1.id), status: "approved", startDate: "2026-12-15", endDate: "2026-12-15" });
  return { companyId: company._id as mongoose.Types.ObjectId, projectId: project._id as mongoose.Types.ObjectId, adminId: admin._id as mongoose.Types.ObjectId };
}

beforeAll(async () => {
  await startMongo();
  await clearDb();
  G = await seedM08Golden();
  other = await seedOtherCompany();
  await Promise.all([Project.init(), WorkItem.init(), ProgressEntry.init()]);
}, 120_000);

afterAll(async () => {
  await stopMongo();
});

const cents = (euros: number) => Math.round(euros * 100);

describe("golden dataset (M08 §5), period 2026, asOf 2026-12-15T12:00Z", () => {
  let data: ConstructionDashboardData;
  beforeAll(async () => {
    data = await dashboard(G.company.id);
  });

  it("default statuses: counts, team and every money KPI exactly", () => {
    expect(data.asOf).toBe(ASOF);
    expect(data.kpis.projects).toEqual({ activeCount: 1, upcomingCount: 1, delayedCount: 1 });
    expect(data.kpis.team).toEqual({ assignedEmployees: 4, absentToday: 1, available: 3 });
    expect(data.kpis.money).toEqual({
      contractualHT: cents(21000),
      completedHT: cents(5500),
      invoicedHT: cents(4300),
      invoicedInPeriodHT: cents(4300),
      paymentsReceivedTTC: cents(3000),
      paymentsReceivedToDateTTC: cents(3000),
      outstandingTTC: cents(2031),
      closedOutstandingTTC: 0,
      completedNotInvoicedHT: cents(1200),
      remainingToInvoiceOnContractHT: cents(16700),
      marginIndicator: cents(5500), // no cost recorded on the golden projects
    });
  });

  it("project rows: P1 value-weighted progress 61.1111 vs expected 73.3333 (behind), P2 upcoming; drill-down hrefs", () => {
    const byId = new Map(data.projects.items.map((row) => [row.projectId, row]));
    expect(data.projects.pagination).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(byId.get(G.projects.p1.id)).toMatchObject({
      number: "PRJ-2026-801",
      name: "Résidence Les Tilleuls",
      clientName: "Copropriété Les Tilleuls",
      supervisor: { id: G.users.s1.id, name: G.users.s1.name },
      status: "in_progress",
      startDate: "2026-11-01",
      endDate: "2026-12-31",
      progressPct: 61.1111,
      expectedPct: 73.3333,
      scheduleStatus: "behind",
      teamCount: 3,
      absentCount: 1,
      alertsCount: 1,
      href: `/projects/${G.projects.p1.id}`,
      contractualHT: cents(9000),
      completedHT: cents(5500),
      invoicedHT: cents(4300),
      completedNotInvoicedHT: cents(1200),
    });
    expect(byId.get(G.projects.p2.id)).toMatchObject({ status: "planned", progressPct: 0, scheduleStatus: "on_track", teamCount: 1, absentCount: 0, alertsCount: 2, contractualHT: cents(12000) });
    // Default sort endDate asc: P1 (31 Dec) before P2 (28 Feb).
    expect(data.projects.items.map((row) => row.projectId)).toEqual([G.projects.p1.id, G.projects.p2.id]);
  });

  it("alerts: P1 behind schedule; P2 shortage 30 and delivery risk (late), deep links to the tabs", () => {
    expect(data.alerts.delays).toEqual([
      expect.objectContaining({ id: G.alerts.delay, kind: "behind", projectId: G.projects.p1.id, expectedPct: 73.3333, progressPct: 61.1111, gapPts: 12.2222, href: `/projects/${G.projects.p1.id}?tab=progress` }),
    ]);
    expect(data.alerts.materials.map((alert) => [alert.id, alert.kind, alert.quantity, alert.reason, alert.neededBy, alert.expectedDate, alert.materialName, alert.href])).toEqual([
      [G.alerts.shortage, "shortage", 30, "shortage", "2027-01-08", null, "Membrane EPDM", `/projects/${G.projects.p2.id}?tab=materials`],
      [G.alerts.risk, "delivery_risk", 30, "late", "2027-01-08", "2027-01-12", "Membrane EPDM", `/projects/${G.projects.p2.id}?tab=materials`],
    ]);
  });

  it("charts: status breakdown, progress distribution and the 12-month series ending in December", () => {
    expect(data.charts.statusBreakdown).toEqual([
      { status: "planned", count: 1 },
      { status: "in_progress", count: 1 },
    ]);
    expect(data.charts.progressDistribution.find((bucket) => bucket.bucket === "50-75")?.count).toBe(1);
    expect(data.charts.progressDistribution.find((bucket) => bucket.bucket === "0-25")?.count).toBe(1);
    const monthly = data.charts.monthly!;
    expect(monthly).toHaveLength(12);
    expect(monthly.at(-1)).toMatchObject({ key: "2026-12", completedHT: cents(3500), invoicedHT: cents(2300), paymentsTTC: cents(660) });
    expect(monthly.at(-2)).toMatchObject({ key: "2026-11", completedHT: cents(2000), invoicedHT: cents(2000), paymentsTTC: cents(2340) });
  });

  it("status=all adds P3: contract 26,000, completed 10,500, invoiced 9,300, payments 8,850, not invoiced still 1,200", async () => {
    const all = await dashboard(G.company.id, { status: "all" });
    expect(all.kpis.money).toMatchObject({
      contractualHT: cents(26000),
      completedHT: cents(10500),
      invoicedHT: cents(9300),
      paymentsReceivedTTC: cents(8850),
      completedNotInvoicedHT: cents(1200),
      remainingToInvoiceOnContractHT: cents(16700),
      outstandingTTC: cents(2031),
    });
    expect(all.projects.pagination.total).toBe(3);
    expect(all.charts.statusBreakdown).toEqual([
      { status: "planned", count: 1 },
      { status: "in_progress", count: 1 },
      { status: "completed", count: 1 },
    ]);
  });

  it("supervisorId=S2: only P2 → contract 12,000, 1 assigned, no delay, 2 material alerts", async () => {
    const s2 = await dashboard(G.company.id, { supervisorId: G.users.s2.id });
    expect(s2.projects.items.map((row) => row.projectId)).toEqual([G.projects.p2.id]);
    expect(s2.kpis.money?.contractualHT).toBe(cents(12000));
    expect(s2.kpis.team.assignedEmployees).toBe(1);
    expect(s2.alerts.delays).toHaveLength(0);
    expect(s2.alerts.materials).toHaveLength(2);
  });

  it("period = December 2026: invoiced in period 2,300 (2,500 − 200), payments 660; snapshots unchanged", async () => {
    const december = await dashboard(G.company.id, { period: "month", year: "2026", month: "12" });
    expect(december.filters.period).toEqual({ kind: "month", label: "Dec 2026", startDate: "2026-12-01", endDateExclusive: "2027-01-01" });
    expect(december.kpis.money).toMatchObject({ invoicedInPeriodHT: cents(2300), paymentsReceivedTTC: cents(660), contractualHT: cents(21000), completedHT: cents(5500), invoicedHT: cents(4300), outstandingTTC: cents(2031) });
  });

  it("clientId / search filters (regex escaped)", async () => {
    expect((await dashboard(G.company.id, { clientId: G.clients.c2 })).projects.items.map((row) => row.projectId)).toEqual([G.projects.p2.id]);
    expect((await dashboard(G.company.id, { search: "kirch" })).projects.items.map((row) => row.projectId)).toEqual([G.projects.p2.id]);
    expect((await dashboard(G.company.id, { search: "PRJ-2026-801" })).projects.items.map((row) => row.projectId)).toEqual([G.projects.p1.id]);
    expect((await dashboard(G.company.id, { search: ".*" })).projects.items).toHaveLength(0);
  });

  it("schedule=delayed (M08-D13) filters the table only: P1 row, KPIs / alerts / charts over every filtered project", async () => {
    const delayed = await dashboard(G.company.id, { schedule: "delayed" });
    expect(delayed.projects.items.map((row) => row.projectId)).toEqual([G.projects.p1.id]);
    expect(delayed.projects.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(delayed.kpis).toEqual(data.kpis);
    expect(delayed.alerts).toEqual(data.alerts);
    expect(delayed.charts).toEqual(data.charts);
  });

  it("sorting and pagination", async () => {
    const byMoney = await dashboard(G.company.id, { sort: "contractualHT" });
    expect(byMoney.filters.order).toBe("desc");
    expect(byMoney.projects.items.map((row) => row.projectId)).toEqual([G.projects.p2.id, G.projects.p1.id]);
    const byName = await dashboard(G.company.id, { sort: "name", order: "desc", limit: "1", page: "2" });
    expect(byName.projects.items.map((row) => row.name)).toEqual(["Bureau Kirchberg"]);
    expect(byName.projects.pagination).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    const byProgress = await dashboard(G.company.id, { sort: "progressPct", order: "asc" });
    expect(byProgress.projects.items.map((row) => row.projectId)).toEqual([G.projects.p2.id, G.projects.p1.id]);
  });
});

describe("without projectFinancials (field staff E1, M08-D9)", () => {
  it("sees only P1, no money key anywhere, alerts without cost fields; operational numbers identical", async () => {
    const projectIds = await accessibleProjectIds({ companyId: G.company.id, userId: G.users.e1.id, role: "technician", now: new Date(ASOF) });
    const data = await dashboard(G.company.id, {}, { includeFinancials: false, projectIds });
    expect(data.projects.items.map((row) => row.projectId)).toEqual([G.projects.p1.id]);
    const keys = keysDeep(data);
    for (const key of DASHBOARD_MONEY_KEYS) expect(keys.has(key), key).toBe(false);
    expect([...keys].filter((key) => /price|cost|amount|total(?!Pages)/i.test(key) && key !== "total")).toEqual([]);
    expect(data.kpis).toEqual({ projects: { activeCount: 1, upcomingCount: 0, delayedCount: 1 }, team: { assignedEmployees: 3, absentToday: 1, available: 2 } });
    expect(data.projects.items[0]).toMatchObject({ progressPct: 61.1111, scheduleStatus: "behind" });
  });

  it("a manager without money: same counts as the golden default, money keys absent", async () => {
    const data = await dashboard(G.company.id, {}, { includeFinancials: false });
    expect(data.kpis).toEqual({ projects: { activeCount: 1, upcomingCount: 1, delayedCount: 1 }, team: { assignedEmployees: 4, absentToday: 1, available: 3 } });
    expect(data.alerts.materials).toHaveLength(2);
    expect(data.charts.monthly).toBeUndefined();
    for (const key of DASHBOARD_MONEY_KEYS) expect(keysDeep(data).has(key), key).toBe(false);
  });

  it("stripDashboardMoney removes the keys at any depth without mutating its input", () => {
    const input = { a: { money: 1, b: [{ contractualHT: 1, keep: 2 }] }, monthly: [], keep: new Date(0) };
    expect(stripDashboardMoney(input)).toEqual({ a: { b: [{ keep: 2 }] }, keep: new Date(0) });
    expect(input.a.money).toBe(1);
  });
});

describe("tenant isolation", () => {
  it("the other company sees only its own project and numbers", async () => {
    const data = await dashboard(other.companyId);
    expect(data.projects.items.map((row) => row.projectId)).toEqual([String(other.projectId)]);
    expect(data.kpis.money).toMatchObject({ contractualHT: cents(7000), completedHT: cents(2100), invoicedHT: cents(1000), paymentsReceivedTTC: cents(1170), outstandingTTC: 0 });
    // The team of the project page: the person in charge and the planned worker (24 Dec 2026 P2-19).
    expect(data.kpis.team).toEqual({ assignedEmployees: 2, absentToday: 0, available: 2 });
    expect(JSON.stringify(data)).not.toContain("Copropriété");
  });

  it("the other company's filter by a golden supervisor / client returns nothing", async () => {
    const bySupervisor = await dashboard(other.companyId, { supervisorId: G.users.s2.id, status: "all" });
    expect(bySupervisor.projects.items).toEqual([]);
    expect(bySupervisor.kpis.money?.contractualHT).toBe(0);
    expect((await dashboard(other.companyId, { clientId: G.clients.c1, status: "all" })).projects.items).toEqual([]);
  });

  it("the golden numbers ignore the traps (the other company's invoice / credit / payment / progress / assignment / absence)", async () => {
    const data = await dashboard(G.company.id);
    expect(data.kpis.money?.invoicedHT).toBe(cents(4300));
    expect(data.kpis.money?.paymentsReceivedToDateTTC).toBe(cents(3000));
    expect(data.kpis.money?.completedHT).toBe(cents(5500));
    expect(data.kpis.team).toEqual({ assignedEmployees: 4, absentToday: 1, available: 3 });
  });
});

describe("query budget and indexes", () => {
  it("a constant number of queries (≤ 16 with money, ≤ 9 without; + 3 progress parts from 20 projects, M08-D22), whatever the number of projects", async () => {
    const withMoney = await countQueries(() => dashboard(G.company.id));
    const withoutMoney = await countQueries(() => dashboard(G.company.id, {}, { includeFinancials: false }));
    // Client report 24 Dec 2026 P1-10: +2 fixed queries (site orders and their invoices, for the cost of the materials).
    // Client report B6: +1 fixed query (closed chantiers whose invoices are still owed count in the money KPIs).
    expect(withMoney.count, withMoney.calls.join("\n")).toBe(16);
    expect(withoutMoney.count, withoutMoney.calls.join("\n")).toBe(9);
    expect(withoutMoney.calls.some((call) => /invoices|payments|timeentries/.test(call))).toBe(false);

    // 25 more projects with work items, progress and invoices: same number of queries.
    const admin = new mongoose.Types.ObjectId(G.users.administrator.id);
    const client = await makeClient({ userId: admin, companyId: G.company.id });
    for (let index = 0; index < 25; index += 1) {
      const project = await makeProject({ companyId: G.company.id, createdBy: admin, clientId: client._id, number: `PRJ-Q-${index}`, status: "on_hold", startDate: new Date("2026-10-01T00:00:00.000Z"), endDate: new Date("2027-06-30T00:00:00.000Z") });
      const wi = await makeWorkItem({ companyId: G.company.id, projectId: project._id, order: 1, description: "Q", contractQuantity: 2, unitPriceExcludingTax: 1000 });
      await makeProgressEntry({ companyId: G.company.id, projectId: project._id, workItemId: wi._id, recordedBy: admin, inputValue: 1, cumulativeQuantity: 1, cumulativePercent: 50, recordedAt: new Date("2026-12-01T10:00:00.000Z") });
      await makeProjectInvoice({ userId: admin, companyId: G.company.id, projectId: project._id, client, invoiceKind: "standard", invoiceNumber: `FAC-2026-${500 + index}`, sequence: 500 + index, date: new Date("2026-12-01T10:00:00.000Z"), totalExcludingTax: 500, totalVat: 85 });
    }
    const many = await countQueries(() => dashboard(G.company.id));
    // M08-D22: from 20 projects on, the progress aggregate runs as PROGRESS_CHUNKS parallel parts: a fixed +3, still
    // independent of the project count (≤ 19 with money; the 52-project check below proves it stays constant).
    expect(many.count, many.calls.join("\n")).toBe(withMoney.count + PROGRESS_CHUNKS - 1);
    expect(many.count).toBeLessThanOrEqual(19);
    expect(many.result.projects.pagination.total).toBe(27);
    // The 25 on-hold projects add 25 × 10.00 € contract, 25 × 10.00 € completed and 25 × 5.00 € invoiced.
    expect(many.result.kpis.money).toMatchObject({ contractualHT: cents(21000 + 500), completedHT: cents(5500 + 250), invoicedHT: cents(4300 + 125) });
    for (let index = 25; index < 50; index += 1) {
      await makeProject({ companyId: G.company.id, createdBy: admin, clientId: client._id, number: `PRJ-Q-${index}`, status: "on_hold", startDate: new Date("2026-10-01T00:00:00.000Z"), endDate: new Date("2027-06-30T00:00:00.000Z") });
    }
    const more = await countQueries(() => dashboard(G.company.id));
    expect(more.count).toBe(many.count);
    expect(more.result.projects.pagination.total).toBe(52);
    await Project.updateMany({ companyId: G.company.id, number: /^PRJ-Q-/ }, { $set: { deletedAt: new Date() } });
  });

  it("the Project, WorkItem and ProgressEntry queries are index-served (no COLLSCAN)", async () => {
    const companyId = new mongoose.Types.ObjectId(G.company.id);
    const projectIds = [G.projects.p1.id, G.projects.p2.id].map((id) => new mongoose.Types.ObjectId(id));
    const q = query();
    await expectIndexUsed(Project, dashboardProjectMatch({ companyId, query: q, projectIds: null }), {}, 2001);
    await expectIndexUsed(Project, dashboardProjectMatch({ companyId, query: { ...q, supervisorId: G.users.s2.id }, projectIds: null }), {}, 2001);
    const workItems = await expectIndexUsed(WorkItem, { companyId, projectId: { $in: projectIds }, deletedAt: null }, {}, 1000);
    expect(workItems.indexes.some((name) => name.startsWith("companyId_1_projectId_1"))).toBe(true);
    const progress = await expectIndexUsed(ProgressEntry, progressMatch(companyId, projectIds, new Date(ASOF)), {}, 1000);
    expect(progress.indexes).toContain("companyId_1_projectId_1_recordedAt_-1__id_-1");
  });

  it("more than 2,000 filtered projects → 400 construction.errors.tooManyProjects", async () => {
    const company = await makeCompany({ featureFlags: { construction: true } });
    const admin = new mongoose.Types.ObjectId();
    const docs = Array.from({ length: 2001 }, (_, index) => ({
      companyId: company._id,
      number: `BIG-${index}`,
      name: `Big ${index}`,
      clientId: new mongoose.Types.ObjectId(),
      status: "planned",
      createdBy: admin,
      deletedAt: null,
    }));
    await Project.collection.insertMany(docs);
    const error = await dashboard(company._id).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DashboardError);
    expect(error).toMatchObject({ status: 400, messageKey: createI18nKey("construction.errors.tooManyProjects") });
  });
});
