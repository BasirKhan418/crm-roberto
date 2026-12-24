/**
 * Client report of 17 Dec 2026, project screens, against a real (in-memory) database:
 * - R1/R2: the Time tab totals carry the cost; an entry without costRateSnapshot is costed at the worker's current
 *   hourly cost rate (time list, profitability, dashboard margin), and the one-off backfill is dry-run by default and
 *   idempotent;
 * - R12: « Facturé HT » covers the same chantiers as « Marché HT » (a closed chantier still owed only counts in the
 *   collection tiles);
 * - R14: a project made from a signed quote never starts at « Prospect » (status or step);
 * - R15: a site address country given as a name becomes its ISO code, else the company's country;
 * - R20: the completion report's work items carry their display numbers;
 * - R21: a new version of a completion report keeps the réserves already lifted.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import CompletionReport from "@/db/models/CompletionReport";
import Project from "@/db/models/Project";
import TimeEntry from "@/db/models/TimeEntry";
import { createCompletionReport, createCompletionVersion, type CompletionActor, type CompletionProject } from "@/db/repository/completion-report";
import { getConstructionDashboard, resolveDashboardClock } from "@/db/repository/construction-dashboard";
import { getProjectProfitability } from "@/db/repository/profitability";
import { type ProjectAccess } from "@/db/repository/project";
import { listTimeEntries } from "@/db/repository/time-entry";
import { createProjectFromQuote } from "@/db/repository/work-item";
import { loadTenantScope } from "@/lib/company-scope";
import { runTimeEntryCostRateBackfill } from "@/scripts/backfill-time-entry-cost-rate";
import {
  makeClient,
  makeCompanyProfile,
  makeProject,
  makeProjectInvoice,
  makeQuote,
  makeTimeEntry,
  makeUser,
  makeWorkflowDefinition,
  makeWorkItem,
} from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { constructionDashboardQuerySchema } from "@/validators/construction-dashboard.schema";
import { timeEntryListQuerySchema } from "@/validators/time-entry.schema";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let client: Awaited<ReturnType<typeof makeClient>>;
let admin: ProjectAccess;
let sequence = 0;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Chantiers SA");
  client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  admin = { userId: A.admin.id, role: "administrator", canManage: true };
});

const oid = (value: unknown) => new mongoose.Types.ObjectId(String(value));

async function timeFixture() {
  const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-T-1", status: "in_progress" });
  const rated = await makeUser({ companyId: A.companyId, role: "technician", name: "Alice", hourlyCostRate: 50 });
  const unrated = await makeUser({ companyId: A.companyId, role: "technician", name: "Bob" });
  // 2 h frozen at 40 €/h, 3 h logged before Alice had a rate (null snapshot → 50 €/h now), 1 h of Bob (no rate at all).
  await makeTimeEntry({ companyId: A.companyId, projectId: project._id, userId: rated._id, date: "2026-12-01", hours: 2, costRateSnapshot: 40 });
  const legacy = await makeTimeEntry({ companyId: A.companyId, projectId: project._id, userId: rated._id, date: "2026-12-02", hours: 3, costRateSnapshot: null });
  await makeTimeEntry({ companyId: A.companyId, projectId: project._id, userId: unrated._id, date: "2026-12-02", hours: 1, costRateSnapshot: null });
  return { project, rated, unrated, legacy };
}

describe("R1/R2: time cost with a missing snapshot", () => {
  it("the Time tab totals carry the cost, a null snapshot uses the worker's current rate", async () => {
    const { project, rated, unrated, legacy } = await timeFixture();
    const result = await listTimeEntries({
      companyId: A.companyId,
      access: { userId: A.admin.id, role: "administrator", canManage: true },
      query: timeEntryListQuerySchema.parse({ projectId: String(project._id) }),
    });
    if (!result.success) throw new Error(result.message);
    expect(result.data.totals).toMatchObject({ hours: 6, cost: 230, hoursWithoutRate: 1 });
    const byUser = new Map(result.data.totals.byUser.map((row) => [row.userId, row]));
    expect(byUser.get(String(rated._id))).toMatchObject({ hours: 5, cost: 230, hoursWithoutRate: 0 });
    expect(byUser.get(String(unrated._id))).toMatchObject({ hours: 1, cost: 0, hoursWithoutRate: 1 });
    const item = result.data.items.find((entry) => String(entry._id) === String(legacy._id));
    expect(item).toMatchObject({ cost: 150, costRateSnapshot: null });
  });

  it("profitability counts the fallback rate and only the hours without any rate stay uncosted", async () => {
    const { project, rated } = await timeFixture();
    const result = await getProjectProfitability({ companyId: A.companyId, access: admin, id: String(project._id) });
    expect(result).toMatchObject({ labourHours: 6, labourCost: 230, hoursWithoutRate: 1, missingRates: true });
    expect(result!.byUser.find((row) => row.userId === String(rated._id))).toMatchObject({ hours: 5, labourCost: 230, hoursWithoutRate: 0 });
  });

  it("another company's user with the same id pattern never lends its rate", async () => {
    const { project, unrated } = await timeFixture();
    const B = await seedTenant("Other SA");
    await mongoose.connection.db!.collection("users").updateOne({ _id: oid(B.admin.id) }, { $set: { hourlyCostRate: 999 } });
    await TimeEntry.updateMany({ userId: unrated._id }, { $set: { userId: oid(B.admin.id) } });
    const result = await getProjectProfitability({ companyId: A.companyId, access: admin, id: String(project._id) });
    expect(result).toMatchObject({ labourCost: 230, hoursWithoutRate: 1 });
  });

  it("the backfill is a dry run by default, writes with apply, and is idempotent", async () => {
    const { legacy, unrated } = await timeFixture();
    const dry = await runTimeEntryCostRateBackfill({ apply: false });
    expect(dry).toMatchObject({ apply: false, scanned: 2, updated: 1, withoutRate: 1 });
    expect((await TimeEntry.findById(legacy._id).lean<{ costRateSnapshot: number | null }>())!.costRateSnapshot).toBeNull();

    const applied = await runTimeEntryCostRateBackfill({ apply: true });
    expect(applied).toMatchObject({ apply: true, scanned: 2, updated: 1, withoutRate: 1 });
    expect((await TimeEntry.findById(legacy._id).lean<{ costRateSnapshot: number | null }>())!.costRateSnapshot).toBe(50);
    expect((await TimeEntry.findOne({ userId: unrated._id }).lean<{ costRateSnapshot: number | null }>())!.costRateSnapshot).toBeNull();

    const again = await runTimeEntryCostRateBackfill({ apply: true });
    expect(again).toMatchObject({ scanned: 1, updated: 0, withoutRate: 1 });
  });
});

describe("R12: « Marché HT » and « Facturé HT » cover the same chantiers", () => {
  it("a closed chantier still owed is shown on its own, never inside a tile (client report 24 Dec 2026 P2-19)", async () => {
    const asOf = "2026-12-15T12:00:00.000Z";
    const open = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-D-1", status: "in_progress", startDate: new Date("2026-10-01T00:00:00.000Z"), endDate: new Date("2027-03-31T00:00:00.000Z") });
    const closed = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-D-2", status: "completed", startDate: new Date("2026-06-01T00:00:00.000Z"), endDate: new Date("2026-11-15T00:00:00.000Z") });
    await makeWorkItem({ companyId: A.companyId, projectId: open._id, order: 1, description: "Gros œuvre", contractQuantity: 10, unitPriceExcludingTax: 10000 });
    await makeWorkItem({ companyId: A.companyId, projectId: closed._id, order: 1, description: "Toiture", contractQuantity: 1, unitPriceExcludingTax: 50000 });
    await makeProjectInvoice({ userId: A.admin.id, companyId: A.companyId, projectId: open._id, client, invoiceKind: "standard", invoiceNumber: "FAC-2026-001", sequence: 1, date: new Date("2026-12-01T10:00:00.000Z"), totalExcludingTax: 30000, totalVat: 5100 });
    await makeProjectInvoice({ userId: A.admin.id, companyId: A.companyId, projectId: closed._id, client, invoiceKind: "standard", invoiceNumber: "FAC-2026-002", sequence: 2, date: new Date("2026-12-02T10:00:00.000Z"), totalExcludingTax: 50000, totalVat: 8500 });

    const query = constructionDashboardQuerySchema({ allowAsOf: true }).parse({ period: "year", year: "2026", asOf });
    const data = await getConstructionDashboard({
      companyId: A.companyId,
      tenant: await loadTenantScope(A.companyId),
      query,
      includeFinancials: true,
      clock: resolveDashboardClock(query, new Date("2027-03-01T00:00:00.000Z")),
      projectIds: null,
    });
    // Marché = the open chantier only (100 000 cents); Facturé follows it (30 000), not 30 000 + 50 000.
    expect(data.kpis.money).toMatchObject({ contractualHT: 100000, invoicedHT: 30000, invoicedInPeriodHT: 30000 });
    // Every tile covers the open chantier; the closed one's unpaid invoice (B6) stays visible next to it.
    expect(data.kpis.money).toMatchObject({ outstandingTTC: 35100, closedOutstandingTTC: 58500 });
  });
});

describe("R14/R15: project made from a signed quote", () => {
  async function create(input: Record<string, unknown>, siteAddress?: string | null) {
    sequence += 1;
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "accepted", sequence });
    if (siteAddress !== undefined) await mongoose.connection.db!.collection("quotes").updateOne({ _id: quote._id }, { $set: { siteAddress } });
    return createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: admin, userId: A.admin.id, quoteId: String(quote._id), input, customFields: {} });
  }

  it("a « Prospect » (draft) step is refused", async () => {
    const KEYS = ["prospect", "signed", "in_progress", "closed"];
    const steps = KEYS.map((key, order) => ({ key, label: { en: key, fr: key }, color: "gray", order, isInitial: order === 0, isFinal: order === KEYS.length - 1 }));
    const transitions = KEYS.slice(1).map((to, index) => ({ from: KEYS[index], to, allowedRoles: [], requireComment: false }));
    await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "project", isActive: true, steps, transitions } as never);
    const refused = await create({ workflowStep: "prospect" });
    expect(refused).toMatchObject({ success: false, status: 400, field: "workflowStep" });
    const accepted = await create({ workflowStep: "signed" });
    expect(accepted.success).toBe(true);
  });

  it("a country name becomes its ISO code; none recognised → the company's country", async () => {
    await makeCompanyProfile({ ownerUserId: A.admin.id, companyId: A.companyId, companyName: "Chantiers SA" });
    const named = await create({ siteAddress: { street: "1 rue Haute", postalCode: "4210", city: "Esch", country: "luxembourg" } });
    if (!named.success) throw new Error(named.message);
    expect((await Project.findById(named.data.project._id).lean<{ siteAddress: { country: string } }>())!.siteAddress.country).toBe("LU");

    const missing = await create({ siteAddress: { street: "2 rue Basse", postalCode: "1000", city: "Ville", country: null } });
    if (!missing.success) throw new Error(missing.message);
    // makeCompanyProfile stores « Luxembourg » (a name): the project gets LU.
    expect((await Project.findById(missing.data.project._id).lean<{ siteAddress: { country: string } }>())!.siteAddress.country).toBe("LU");

    const fromQuote = await create({}, "5 rue du Pont, 75001 Paris");
    if (!fromQuote.success) throw new Error(fromQuote.message);
    expect((await Project.findById(fromQuote.data.project._id).lean<{ siteAddress: { country: string } }>())!.siteAddress.country).toBe("LU");
  });
});

describe("R20/R21: completion report", () => {
  const actor = (): CompletionActor => ({ userId: A.admin.id, name: "Admin", locale: "fr", canManage: true, canViewMoney: true, ip: null, userAgent: null });
  const asProject = (row: { _id: mongoose.Types.ObjectId; companyId: mongoose.Types.ObjectId; clientId: mongoose.Types.ObjectId }): CompletionProject => ({
    _id: row._id,
    companyId: row.companyId,
    clientId: row.clientId,
    number: "PRJ-C-1",
    name: "Villa",
  });

  it("work items get their display numbers (older project without numbers)", async () => {
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-C-1", status: "in_progress" });
    await makeWorkItem({ companyId: A.companyId, projectId: project._id, order: 1, kind: "section", description: "Gros œuvre" });
    await makeWorkItem({ companyId: A.companyId, projectId: project._id, order: 2, level: 1, description: "Béton", contractQuantity: 1, unitPriceExcludingTax: 1000 });
    await makeWorkItem({ companyId: A.companyId, projectId: project._id, order: 3, level: 1, description: "Coffrage", contractQuantity: 1, unitPriceExcludingTax: 1000 });
    await makeWorkItem({ companyId: A.companyId, projectId: project._id, order: 4, kind: "section", description: "Toiture" });
    await makeWorkItem({ companyId: A.companyId, projectId: project._id, order: 5, level: 1, description: "Tuiles", contractQuantity: 1, unitPriceExcludingTax: 1000 });
    const result = await createCompletionReport({ companyId: oid(A.companyId), project: asProject(project), actor: actor(), input: {} as never });
    if (!result.success) throw new Error(result.message);
    const stored = await CompletionReport.findById(result.data._id).lean<{ workSnapshot: Array<{ number: string | null; description: string }> }>();
    expect(stored!.workSnapshot.map((row) => [row.number, row.description])).toEqual([
      ["1.1", "Béton"],
      ["1.2", "Coffrage"],
      ["2.1", "Tuiles"],
    ]);
  });

  it("a new version keeps the réserves already lifted", async () => {
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-C-1", status: "in_progress" });
    const created = await createCompletionReport({ companyId: oid(A.companyId), project: asProject(project), actor: actor(), input: {} as never });
    if (!created.success) throw new Error(created.message);
    const resolvedAt = new Date("2026-12-10T09:00:00.000Z");
    const lifted = { _id: new mongoose.Types.ObjectId(), description: "Joint à refaire", mediaIds: [], dueDate: null, addedBy: "company", resolvedAt, resolvedBy: oid(A.admin.id) };
    const open = { _id: new mongoose.Types.ObjectId(), description: "Peinture", mediaIds: [], dueDate: null, addedBy: "customer", resolvedAt: null, resolvedBy: null };
    await CompletionReport.collection.updateOne({ _id: oid(created.data._id) }, { $set: { status: "signed", reservations: [lifted, open] } });

    const next = await createCompletionVersion({ companyId: oid(A.companyId), project: asProject(project), reportId: String(created.data._id), actor: actor() });
    if (!next.success) throw new Error(next.message);
    const stored = await CompletionReport.findById(next.data._id).lean<{ version: number; reservations: Array<{ description: string; resolvedAt: Date | null; resolvedBy: unknown }> }>();
    expect(stored!.version).toBe(2);
    const byText = new Map(stored!.reservations.map((row) => [row.description, row]));
    expect(byText.get("Joint à refaire")!.resolvedAt?.toISOString()).toBe(resolvedAt.toISOString());
    expect(String(byText.get("Joint à refaire")!.resolvedBy)).toBe(A.admin.id);
    expect(byText.get("Peinture")!.resolvedAt).toBeNull();
  });
});
