/**
 * M03/B1: project repository and routes (numbering continuity, references, team visibility, status
 * machine, soft delete rules, summary with the string Expense.projectId, links, audit, money stripping).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Expense from "@/db/models/Expense";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import {
  createProject,
  getProjectSummary,
  listProjects,
  setProjectLink,
  setProjectStatus,
  softDeleteProject,
  type ProjectAccess,
} from "@/db/repository/project";
import { GET as listRoute, POST as createRoute } from "@/app/api/projects/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/summary/route";
import { POST as transitionRoute } from "@/app/api/workflows/transition/route";
import { makeClient, makeExpense, makeInvoice, makeQuote, makeUser, makeWorkflowDefinition, makeWorkItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { projectListQuerySchema, type CreateProjectInput } from "@/validators/project.schema";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let clientA: mongoose.Types.ObjectId;
let clientB: mongoose.Types.ObjectId;
let docs: Record<"a" | "a2" | "b", Awaited<ReturnType<typeof makeClient>>>;

const admin = (t: Tenant): ProjectAccess => ({ userId: t.admin.id, role: "administrator", canManage: true });
const tech = (t: Tenant): ProjectAccess => ({ userId: t.technician.id, role: "technician", canManage: false });

async function addUser(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager" });
  tenant.scope.companyUserIds.push(user._id as mongoose.Types.ObjectId);
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function create(t: Tenant, input: Partial<CreateProjectInput> = {}, client = clientA) {
  const result = await createProject({
    companyId: t.companyId,
    scope: t.scope,
    userId: t.admin.id,
    input: { name: "Site", clientId: String(client), ...input } as CreateProjectInput,
    customFields: {},
  });
  if (!result.success) throw new Error(result.message);
  return result.data;
}

const list = (t: Tenant, access: ProjectAccess, query: Record<string, unknown> = {}) =>
  listProjects({ companyId: t.companyId, scope: t.scope, access, query: projectListQuerySchema.parse(query) });

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await Project.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  docs = {
    a: await makeClient({ userId: A.admin.id, companyId: A.companyId }),
    a2: await makeClient({ userId: A.admin.id, companyId: A.companyId }),
    b: await makeClient({ userId: B.admin.id, companyId: B.companyId }),
  };
  clientA = docs.a._id as mongoose.Types.ObjectId;
  clientB = docs.b._id as mongoose.Types.ObjectId;
  session.user = A.admin;
});

describe("numbering", () => {
  it("allocates PRJ-<YYYY>-001, 002… per company, continuously, also under concurrency", async () => {
    const year = new Date().getFullYear();
    const first = await create(A);
    expect(first.number).toBe(`PRJ-${year}-001`);
    const created = await Promise.all(Array.from({ length: 10 }, () => create(A)));
    const numbers = [first.number, ...created.map((p) => p.number)].sort();
    expect(numbers).toEqual(Array.from({ length: 11 }, (_, i) => `PRJ-${year}-${String(i + 1).padStart(3, "0")}`));
    expect((await create(B, {}, clientB)).number).toBe(`PRJ-${year}-001`);
  });

  it("starts in draft, with the creator, enrichment and the initial workflow step", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "project",
      steps: [
        { key: "study", label: { en: "Study", fr: "Étude" }, order: 0, isInitial: true },
        { key: "works", label: { en: "Works", fr: "Travaux" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "study", to: "works" }],
    });
    const project = await create(A, { supervisorId: A.technician.id, teamUserIds: [A.technician.id] });
    expect(project.status).toBe("draft");
    expect(project.workflowStep).toBe("study");
    expect(project.client?._id).toBe(String(clientA));
    expect(project.supervisor?._id).toBe(A.technician.id);
    expect(project.team.map((member) => member._id)).toEqual([A.technician.id]);
    expect(String(project.createdBy)).toBe(A.admin.id);
  });
});

describe("references", () => {
  it.each([
    ["clientId", () => ({ clientId: String(clientB) })],
    ["supervisorId", () => ({ supervisorId: B.admin.id })],
    ["teamUserIds", () => ({ teamUserIds: [A.technician.id, B.technician.id] })],
  ])("another company's %s → 400 projects.invalidReference", async (field, input) => {
    const result = await createProject({
      companyId: A.companyId,
      scope: A.scope,
      userId: A.admin.id,
      input: { name: "X", clientId: String(clientA), ...input() } as CreateProjectInput,
      customFields: {},
    });
    expect(result).toMatchObject({ success: false, status: 400, message: "__i18n__:projects.invalidReference", field });
    expect(await Project.countDocuments({})).toBe(0);
  });
});

describe("team visibility", () => {
  it("technician sees only projects they supervise, are on the team of, or created; admin sees all", async () => {
    const mine = await create(A, { teamUserIds: [A.technician.id] });
    const supervised = await create(A, { supervisorId: A.technician.id });
    await create(A);
    expect((await list(A, admin(A))).pagination.total).toBe(3);
    const visible = await list(A, tech(A));
    expect(visible.items.map((p) => String(p._id)).sort()).toEqual([String(mine._id), String(supervised._id)].sort());
  });

  it("filters by status list, member and search; caps limit at 100", async () => {
    const member = await create(A, { name: "Kitchen", teamUserIds: [A.technician.id] });
    await create(A, { name: "Bathroom" });
    expect((await list(A, admin(A), { memberId: A.technician.id })).items.map((p) => String(p._id))).toEqual([String(member._id)]);
    expect((await list(A, admin(A), { search: "kitch" })).items).toHaveLength(1);
    expect((await list(A, admin(A), { status: ["planned"] })).items).toHaveLength(0);
    expect(projectListQuerySchema.parse({ limit: "500" }).limit).toBe(100);
  });

  it("never lists another company's projects", async () => {
    await create(B, {}, clientB);
    expect((await list(A, admin(A))).pagination.total).toBe(0);
  });
});

describe("status and delete", () => {
  it("follows the machine, stamps completedAt and audits the change", async () => {
    const project = await create(A);
    const id = String(project._id);
    const move = (to: Parameters<typeof setProjectStatus>[0]["to"], access = admin(A)) =>
      setProjectStatus({ companyId: A.companyId, scope: A.scope, access, id, to });
    expect(await move("completed")).toMatchObject({ success: false, status: 409 });
    expect((await move("planned")).success).toBe(true);
    expect((await move("in_progress")).success).toBe(true);
    const done = await move("completed");
    expect(done.success && done.data.completedAt).toBeTruthy();
    const managerAccess: ProjectAccess = { userId: (await addUser(A, "manager")).id, role: "manager", canManage: true };
    expect(await move("in_progress", managerAccess)).toMatchObject({ success: false, status: 403, message: "__i18n__:projects.reopenAdminOnly" });
    const reopened = await move("in_progress");
    expect(reopened.success && reopened.data.completedAt).toBeNull();
    expect(await AuditLog.countDocuments({ entityType: "project", entityId: id, action: "status_changed" })).toBe(4);
  });

  it("soft-deletes only draft or cancelled projects", async () => {
    const draft = await create(A);
    const planned = await create(A);
    await setProjectStatus({ companyId: A.companyId, scope: A.scope, access: admin(A), id: String(planned._id), to: "planned" });
    expect(await softDeleteProject({ companyId: A.companyId, access: admin(A), id: String(planned._id) })).toMatchObject({ success: false, status: 409 });
    expect((await softDeleteProject({ companyId: A.companyId, access: admin(A), id: String(draft._id) })).success).toBe(true);
    expect((await Project.findOne({ _id: draft._id }).lean())?.deletedAt).toBeInstanceOf(Date);
    expect((await list(A, admin(A))).pagination.total).toBe(1);
    expect(await softDeleteProject({ companyId: B.companyId, access: admin(B), id: String(planned._id) })).toMatchObject({ status: 404 });
  });
});

describe("summary and links", () => {
  it("counts linked quotes, invoices and expenses (string projectId) and refuses other clients", async () => {
    const project = await create(A, { budget: { amountExclTax: 9000, hours: 10 } });
    const id = String(project._id);
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client: docs.a, sequence: 1 });
    const invoice = await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client: docs.a, status: "issued", sequence: 1 });
    const otherClientQuote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client: docs.a2, sequence: 2 });
    const expense = await makeExpense({ companyId: A.companyId, userId: A.admin.id, amountExclVatCents: 12345 });
    const foreignQuote = await makeQuote({ userId: B.admin.id, companyId: B.companyId, client: docs.b, sequence: 1 });
    const link = (type: "quote" | "invoice" | "expense", recordId: unknown, linkIt = true) =>
      setProjectLink({ companyId: A.companyId, scope: A.scope, access: admin(A), id, type, recordId: String(recordId), link: linkIt });

    expect((await link("quote", quote._id)).success).toBe(true);
    expect((await link("invoice", invoice._id)).success).toBe(true);
    expect((await link("expense", expense._id)).success).toBe(true);
    expect(await link("quote", otherClientQuote._id)).toMatchObject({ success: false, status: 400, message: "__i18n__:projects.linkOtherClient" });
    expect(await link("quote", foreignQuote._id)).toMatchObject({ success: false, status: 400, message: "__i18n__:projects.linkNotFound" });
    expect((await Expense.findOne({ _id: expense._id }).lean())?.projectId).toBe(id);

    const second = await create(A);
    expect(
      await setProjectLink({ companyId: A.companyId, scope: A.scope, access: admin(A), id: String(second._id), type: "quote", recordId: String(quote._id), link: true })
    ).toMatchObject({ status: 409 });

    const summary = await getProjectSummary({ companyId: A.companyId, scope: A.scope, access: admin(A), id });
    expect(summary?.counts).toMatchObject({ quotes: 1, invoices: 1, expenses: 1 });
    expect(summary?.totals.expensesExclTax).toBe(123.45);
    expect(await AuditLog.countDocuments({ entityType: "project", entityId: id, action: "linked" })).toBe(3);

    expect((await link("quote", quote._id, false)).success).toBe(true);
    expect((await Quote.findOne({ _id: quote._id }).lean())?.projectId).toBeNull();
    expect(await link("quote", quote._id, false)).toMatchObject({ status: 404 });
  });
});

describe("routes", () => {
  it("strips money for a technician (no projectFinancials) and keeps it for an administrator", async () => {
    const project = await create(A, { budget: { amountExclTax: 5000, hours: 20 }, teamUserIds: [A.technician.id] });
    session.user = A.technician;
    const asTech = await (await listRoute(request("/api/projects"))).json();
    expect(asTech.items[0].budget).toEqual({ hours: 20 });
    const summary = await (await summaryRoute(request(`/api/projects/${project._id}/summary`), params(String(project._id)))).json();
    expect(JSON.stringify(summary)).not.toMatch(/amountExclTax|ExclTax|totals/);
    session.user = A.admin;
    const asAdmin = await (await listRoute(request("/api/projects"))).json();
    expect(asAdmin.items[0].budget).toEqual({ amountExclTax: 5000, hours: 20, estimatedCostExclTax: null, initialExclTax: 5000, amendmentsExclTax: 0, contractExclTax: 5000 });
  });

  it("POST creates with 201, notifies new team members (not the actor), ignores status/number/companyId", async () => {
    const response = await createRoute(
      request("/api/projects", "POST", {
        name: "Route project",
        clientId: String(clientA),
        teamUserIds: [A.technician.id, A.admin.id],
        status: "completed",
        number: "HACK-1",
        companyId: String(B.companyId),
      })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.item.status).toBe("draft");
    expect(body.item.number).toMatch(/^PRJ-\d{4}-001$/);
    expect(String(body.item.companyId)).toBe(String(A.companyId));
    expect(await Notification.countDocuments({ type: "project_assigned", userId: A.technician.id })).toBe(1);
    expect(await Notification.countDocuments({ type: "project_assigned", userId: A.admin.id })).toBe(0);
  });

  it("workflow transition on a project outside the technician's team → 404 (visibility guard)", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "project",
      steps: [
        { key: "study", label: { en: "Study", fr: "Étude" }, order: 0, isInitial: true },
        { key: "works", label: { en: "Works", fr: "Travaux" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "study", to: "works" }],
    });
    const hidden = await create(A);
    const standard = await addUser(A, "standard_user");
    session.user = standard;
    const response = await transitionRoute(request("/api/workflows/transition", "POST", { entity: "project", recordId: String(hidden._id), to: "works" }));
    expect(response.status).toBe(404);
    session.user = A.admin;
    const ok = await transitionRoute(request("/api/workflows/transition", "POST", { entity: "project", recordId: String(hidden._id), to: "works" }));
    expect(ok.status).toBe(200);
    expect((await Project.findOne({ _id: hidden._id }).lean())?.workflowStep).toBe("works");
  });
});

describe("test report v3 I7: sorting by budget and progress", () => {
  it("orders by progress (chantiers without work items last) and by budget only with the financial right", async () => {
    const half = await create(A, { name: "Half", budget: { amountExclTax: 5000 } } as Partial<CreateProjectInput>);
    const done = await create(A, { name: "Done", budget: { amountExclTax: 20000 } } as Partial<CreateProjectInput>);
    await create(A, { name: "None", budget: { amountExclTax: 100 } } as Partial<CreateProjectInput>);
    await makeWorkItem({ companyId: A.companyId, projectId: half._id, order: 0, description: "Membrane", completedPercent: 50, status: "in_progress" });
    await makeWorkItem({ companyId: A.companyId, projectId: done._id, order: 0, description: "Membrane", completedPercent: 100, status: "done" });

    const names = (result: Awaited<ReturnType<typeof list>>) => result.items.map((item) => item.name);
    expect(names(await list(A, admin(A), { sortBy: "progress", sortOrder: "desc" }))).toEqual(["Done", "Half", "None"]);
    expect(names(await list(A, admin(A), { sortBy: "progress", sortOrder: "asc" }))).toEqual(["Half", "Done", "None"]);
    const page2 = await list(A, admin(A), { sortBy: "progress", sortOrder: "desc", limit: 1, page: 2 });
    expect(names(page2)).toEqual(["Half"]);
    expect(page2.pagination.total).toBe(3);

    const byBudget = await listProjects({ companyId: A.companyId, scope: A.scope, access: admin(A), query: projectListQuerySchema.parse({ sortBy: "budget", sortOrder: "desc" }), canViewFinancials: true });
    expect(names(byBudget)).toEqual(["Done", "Half", "None"]);
    // Without the financial right the budget order would reveal the amounts: it falls back to the last update.
    const hidden = await list(A, admin(A), { sortBy: "budget", sortOrder: "desc" });
    expect(names(hidden)).toEqual(["None", "Done", "Half"]);
  });
});
