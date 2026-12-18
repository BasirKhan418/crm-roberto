/**
 * M05/B1: assignments + planning through the real route handlers (session mocked): company scoping, permissions,
 * overlap warnings, notifications, default-team assignments of a project created from a quote, the 30 s planning
 * cache and its invalidation, and a 300-project month view (index usage + time budget).
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { createProjectFromQuote } from "@/db/repository/work-item";
import { memoryPlanningCacheSize } from "@/lib/planning/cache";
import { makeAbsence, makeAssignment, makeClient, makeProject, makeQuote, makeUser, makeWorkflowDefinition } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listAssignments, POST as createAssignmentRoute } from "@/app/api/projects/[id]/assignments/route";
import { DELETE as deleteAssignmentRoute, PATCH as patchAssignmentRoute } from "@/app/api/projects/[id]/assignments/[assignmentId]/route";
import { GET as planningRoute } from "@/app/api/planning/route";

let A: Tenant;
let B: Tenant;
let projectA: string;
let projectB: string;
let manager: SessionUser;
let readOnly: SessionUser;

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const pairParams = (id: string, assignmentId: string) => ({ params: Promise.resolve({ id, assignmentId }) });

async function sessionFor(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

function planning(query: string, headers: Record<string, string> = {}) {
  return planningRoute(new NextRequest(new URL(`/api/planning?${query}`, "http://localhost"), { headers }));
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Planning");
  B = await seedTenant("Beta Planning");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Alpha site", status: "in_progress", startDate: new Date("2026-11-01"), endDate: new Date("2027-01-31") }))._id);
  projectB = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Beta site", status: "in_progress", startDate: new Date("2026-11-01"), endDate: new Date("2027-01-31") }))._id);
  manager = await sessionFor(A, "manager");
  readOnly = await sessionFor(A, "read_only");
  session.user = A.admin;
});

const body = (over: Record<string, unknown> = {}) => ({ userId: A.technician.id, startDate: "2026-12-07", endDate: "2026-12-11", startTime: "07:30", departureTime: "06:45", instructions: "Rear gate", ...over });

describe("assignment routes", () => {
  it("creates an assignment (201), notifies the person and writes an audit entry", async () => {
    session.user = manager;
    const response = await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body({ companyId: String(B.companyId), createdBy: B.admin.id, deletedAt: new Date() })), idParams(projectA));
    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.item).toMatchObject({ projectId: projectA, userId: A.technician.id, role: "worker", startDate: "2026-12-07", endDate: "2026-12-11", startTime: "07:30", departureTime: "06:45", instructions: "Rear gate" });
    expect(payload.item.user).toMatchObject({ _id: A.technician.id });
    expect(payload.warnings).toEqual([]);
    const stored = await ProjectAssignment.findOne({ _id: payload.item._id }).lean<{ companyId: mongoose.Types.ObjectId; createdBy: mongoose.Types.ObjectId; deletedAt: Date | null }>();
    expect(String(stored?.companyId)).toBe(String(A.companyId));
    expect(String(stored?.createdBy)).toBe(manager.id);
    expect(stored?.deletedAt).toBeNull();
    expect(await Notification.countDocuments({ userId: A.technician.id, type: "assignment_created", link: "/field" })).toBe(1);
    expect(await ActivityLog.countDocuments({ user: A.technician.id, action: "assignment_created", entityType: "assignment" })).toBe(1);
    expect(await AuditLog.countDocuments({ entityType: "assignment", entityId: payload.item._id, action: "created" })).toBe(1);
  });

  it("does not notify a person who plans themselves", async () => {
    const response = await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body({ userId: A.admin.id })), idParams(projectA));
    expect(response.status).toBe(201);
    expect(await Notification.countDocuments({ userId: A.admin.id, type: "assignment_created" })).toBe(0);
  });

  it("refuses (409) a person already planned on another project at the same hours (Universal Planning P05)", async () => {
    const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const other = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-2", name: "Other site", status: "planned" });
    const existing = await makeAssignment({ companyId: A.companyId, projectId: other._id, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-15" });
    const response = await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body()), idParams(projectA));
    expect(response.status).toBe(409);
    const payload = await response.json();
    expect(payload.message).toBe("__i18n__:planner.errors.conflict");
    expect(payload.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ resourceType: "person", resourceId: A.technician.id, source: "assignment", sourceId: String(existing._id), label: "Other site" })]));
    expect(await ProjectAssignment.countDocuments({ projectId: projectA })).toBe(0);
    expect(await Notification.countDocuments({ userId: A.technician.id, type: "assignment_created" })).toBe(0);
  });

  it("refuses another company's project (404), another company's user (400) and invalid bodies (400)", async () => {
    expect((await createAssignmentRoute(request(`/api/projects/${projectB}/assignments`, "POST", body()), idParams(projectB))).status).toBe(404);
    const foreignUser = await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body({ userId: B.technician.id })), idParams(projectA));
    expect(foreignUser.status).toBe(400);
    expect((await foreignUser.json()).errors[0].field).toBe("userId");
    for (const invalid of [body({ endDate: "2026-12-01" }), body({ startTime: "7h30" }), body({ startDate: "2026-02-30" }), body({ startDate: "2026-01-01", endDate: "2027-01-02" }), body({ role: "boss" })]) {
      expect((await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", invalid), idParams(projectA))).status).toBe(400);
    }
    expect(await ProjectAssignment.countDocuments({})).toBe(0);
  });

  it("refuses suspended, revoked and external-accountant people", async () => {
    const suspended = await makeUser({ companyId: A.companyId, role: "technician" });
    await User.updateOne({ _id: suspended._id }, { $set: { account_status: "suspended" } });
    const accountant = await makeUser({ companyId: A.companyId, role: "external_accountant" });
    for (const userId of [String(suspended._id), String(accountant._id)]) {
      expect((await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body({ userId })), idParams(projectA))).status).toBe(400);
    }
  });

  it("refuses a completed project (409)", async () => {
    const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const done = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-3", status: "completed" });
    expect((await createAssignmentRoute(request(`/api/projects/${done._id}/assignments`, "POST", body()), idParams(String(done._id)))).status).toBe(409);
  });

  it("applies the role matrix: technician and read_only can list, not create; technician cannot edit or delete", async () => {
    const created = await (await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body()), idParams(projectA))).json();
    for (const user of [A.technician, readOnly]) {
      session.user = user;
      expect((await listAssignments(request(`/api/projects/${projectA}/assignments`), idParams(projectA))).status).toBe(200);
      expect((await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body()), idParams(projectA))).status).toBe(403);
      expect((await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${created.item._id}`, "PATCH", { instructions: "x" }), pairParams(projectA, created.item._id))).status).toBe(403);
      expect((await deleteAssignmentRoute(request(`/api/projects/${projectA}/assignments/${created.item._id}`, "DELETE"), pairParams(projectA, created.item._id))).status).toBe(403);
    }
  });

  it("stays open without the Construction module (every sector); returns 403 Feature disabled when Business Center is off", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": false } });
    expect((await listAssignments(request(`/api/projects/${projectA}/assignments`), idParams(projectA))).status).toBe(200);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.businessCenter": false } });
    const response = await listAssignments(request(`/api/projects/${projectA}/assignments`), idParams(projectA));
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Feature disabled");
  });

  it("updates dates/times (audit diff), keeps the person, and soft-deletes", async () => {
    const created = await (await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body()), idParams(projectA))).json();
    const id = created.item._id as string;
    const patched = await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "PATCH", { startTime: "08:00", endDate: "2026-12-12", userId: A.admin.id }), pairParams(projectA, id));
    expect(patched.status).toBe(200);
    expect((await patched.json()).item).toMatchObject({ userId: A.technician.id, startTime: "08:00", endDate: "2026-12-12", departureTime: "06:45" });
    const audit = await AuditLog.findOne({ entityType: "assignment", entityId: id, action: "updated" }).lean<{ oldValue: Record<string, unknown>; newValue: Record<string, unknown> }>();
    expect(audit?.oldValue).toEqual({ endDate: "2026-12-11", startTime: "07:30" });
    expect(audit?.newValue).toEqual({ endDate: "2026-12-12", startTime: "08:00" });
    const before = await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "PATCH", { startDate: "2026-12-20" }), pairParams(projectA, id));
    expect(before.status).toBe(400);

    expect((await deleteAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "DELETE"), pairParams(projectA, id))).status).toBe(200);
    expect(await ProjectAssignment.countDocuments({ _id: id, deletedAt: { $ne: null } })).toBe(1);
    expect((await (await listAssignments(request(`/api/projects/${projectA}/assignments`), idParams(projectA))).json()).items).toEqual([]);
    expect((await deleteAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "DELETE"), pairParams(projectA, id))).status).toBe(404);
  });

  it("never reaches another company's assignment, even through its own project id", async () => {
    const foreign = await makeAssignment({ companyId: B.companyId, projectId: projectB, userId: B.technician.id, createdBy: B.admin.id, startDate: "2026-12-01", endDate: "2026-12-02" });
    expect((await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${foreign._id}`, "PATCH", { instructions: "x" }), pairParams(projectA, String(foreign._id)))).status).toBe(404);
    expect((await patchAssignmentRoute(request(`/api/projects/${projectB}/assignments/${foreign._id}`, "PATCH", { instructions: "x" }), pairParams(projectB, String(foreign._id)))).status).toBe(404);
    expect((await deleteAssignmentRoute(request(`/api/projects/${projectB}/assignments/${foreign._id}`, "DELETE"), pairParams(projectB, String(foreign._id)))).status).toBe(404);
    expect((await listAssignments(request(`/api/projects/${projectB}/assignments`), idParams(projectB))).status).toBe(404);
    expect(await ProjectAssignment.countDocuments({ _id: foreign._id, instructions: "x" })).toBe(0);
  });

  it("lists a project's assignments within a range, in date order", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-14", endDate: "2026-12-15" });
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.admin.id, createdBy: A.admin.id, startDate: "2026-12-01", endDate: "2026-12-02" });
    const all = await (await listAssignments(request(`/api/projects/${projectA}/assignments`), idParams(projectA))).json();
    expect(all.items.map((row: { startDate: string }) => row.startDate)).toEqual(["2026-12-01", "2026-12-14"]);
    const ranged = await (await listAssignments(request(`/api/projects/${projectA}/assignments?from=2026-12-10&to=2026-12-31`), idParams(projectA))).json();
    expect(ranged.items).toHaveLength(1);
  });
});

describe("project created from a quote", () => {
  it("gets one assignment per default-team member over its date range", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const quote = await makeQuote({
      userId: A.admin.id,
      companyId: A.companyId,
      client,
      status: "accepted",
      sequence: 1,
      lines: [{ kind: "item", number: "1", level: 0, name: "Pose", unit: "u", quantity: 2, unitPriceExcludingTax: 1000, vatRate: 17 }],
    });
    const result = await createProjectFromQuote({
      companyId: A.companyId,
      scope: A.scope,
      access: { userId: A.admin.id, role: "administrator", canManage: true },
      userId: A.admin.id,
      quoteId: String(quote._id),
      input: { startDate: new Date("2026-12-14T00:00:00.000Z"), endDate: new Date("2027-01-15T00:00:00.000Z"), supervisorId: manager.id, teamUserIds: [A.technician.id, manager.id] },
      customFields: {},
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const rows = await ProjectAssignment.find({ companyId: A.companyId, projectId: result.data.project._id }).sort({ role: -1 }).lean<Array<{ userId: mongoose.Types.ObjectId; role: string; startDate: Date; endDate: Date }>>();
    expect(rows.map((row) => [String(row.userId), row.role, row.startDate.toISOString().slice(0, 10), row.endDate.toISOString().slice(0, 10)])).toEqual([
      [A.technician.id, "worker", "2026-12-14", "2027-01-15"],
      [manager.id, "supervisor", "2026-12-14", "2027-01-15"],
    ]);
  });

  it("gets none without a complete date range", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "accepted", sequence: 2, lines: [{ kind: "item", number: "1", level: 0, name: "Pose", unit: "u", quantity: 1, unitPriceExcludingTax: 1000, vatRate: 17 }] });
    const result = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: { userId: A.admin.id, role: "administrator", canManage: true }, userId: A.admin.id, quoteId: String(quote._id), input: { teamUserIds: [A.technician.id] }, customFields: {} });
    expect(result.success).toBe(true);
    expect(await ProjectAssignment.countDocuments({ companyId: A.companyId })).toBe(0);
  });
});

describe("GET /api/planning", () => {
  it("returns the week's sites and people of the caller's company only, without money", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-01", endDate: "2026-12-03" });
    await makeAssignment({ companyId: B.companyId, projectId: projectB, userId: B.technician.id, createdBy: B.admin.id, startDate: "2026-12-01", endDate: "2026-12-03" });
    await makeAbsence({ companyId: A.companyId, userId: A.admin.id, status: "approved", startDate: "2026-12-02", endDate: "2026-12-02" });
    await makeAbsence({ companyId: B.companyId, userId: B.admin.id, status: "approved", startDate: "2026-12-02", endDate: "2026-12-02" });
    const response = await planning("from=2026-11-30&to=2026-12-06&granularity=week&asOf=2026-12-02", { "x-no-cache": "1" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.projects.map((row: { id: string }) => row.id)).toEqual([projectA]);
    expect(payload.projects[0]).toMatchObject({ number: "PRJ-A-1", status: "in_progress", assignedCountByBucket: [0, 1, 1, 1, 0, 0, 0], isLate: false });
    const ids = payload.people.map((row: { id: string }) => row.id);
    expect(ids).toContain(A.technician.id);
    expect(ids).not.toContain(B.technician.id);
    expect(payload.totals).toMatchObject({ activeSites: 1, assignedEmployees: 1, absentToday: 1 });
    const text = JSON.stringify(payload);
    expect(text).not.toContain(String(B.companyId));
    expect(text).not.toContain(projectB);
    expect(text).not.toMatch(/"(amount|budget|price|cost|contractAmountExcludingTax|weightedAmount)/i);
  });

  it("weights progress by amount only for callers with projectFinancials", async () => {
    const base = { companyId: A.companyId, projectId: new mongoose.Types.ObjectId(projectA), kind: "item", level: 0, description: "x", contractQuantity: 1, unitPriceExcludingTax: 0 };
    await WorkItem.insertMany([
      { ...base, order: 1, contractAmountExcludingTax: 100_000, completedPercent: 100 },
      { ...base, order: 2, contractAmountExcludingTax: 900_000, completedPercent: 0 },
      { ...base, order: 3, contractAmountExcludingTax: 500_000, completedPercent: 80, status: "removed" },
    ]);
    const asAdmin = await (await planning("from=2026-12-01&to=2026-12-01&granularity=day&asOf=2026-12-02")).json();
    expect(asAdmin.projects[0].progressPercent).toBe(10);
    session.user = A.technician;
    const asTechnician = await (await planning("from=2026-12-01&to=2026-12-01&granularity=day&asOf=2026-12-02")).json();
    expect(asTechnician.projects[0].progressPercent).toBe(50);
  });

  it("filters by supervisor, status and search (escaped)", async () => {
    await mongoose.model("Project").updateOne({ _id: projectA }, { $set: { supervisorId: new mongoose.Types.ObjectId(manager.id) } });
    const q = "from=2026-11-30&to=2026-12-06&granularity=week";
    expect((await (await planning(`${q}&supervisorId=${manager.id}`, { "x-no-cache": "1" })).json()).projects).toHaveLength(1);
    expect((await (await planning(`${q}&supervisorId=${A.admin.id}`, { "x-no-cache": "1" })).json()).projects).toHaveLength(0);
    expect((await (await planning(`${q}&status=planned`, { "x-no-cache": "1" })).json()).projects).toHaveLength(0);
    expect((await (await planning(`${q}&search=alpha`, { "x-no-cache": "1" })).json()).projects).toHaveLength(1);
    expect((await (await planning(`${q}&search=.*`, { "x-no-cache": "1" })).json()).projects).toHaveLength(0);
  });

  it("filters by a step of the chantier journey (report v3 C3)", async () => {
    const steps = ["prospect", "signed", "in_progress"].map((key, order) => ({ key, label: { en: key, fr: key }, color: "gray", order, isInitial: order === 0, isFinal: order === 2 }));
    await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "project", isActive: true, steps, transitions: [] } as never);
    await mongoose.model("Project").updateOne({ _id: projectA }, { $set: { workflowStep: "in_progress" } });
    const q = "from=2026-11-30&to=2026-12-06&granularity=week";
    expect((await (await planning(`${q}&step=in_progress`, { "x-no-cache": "1" })).json()).projects).toHaveLength(1);
    expect((await (await planning(`${q}&step=signed`, { "x-no-cache": "1" })).json()).projects).toHaveLength(0);
    expect((await planning(`${q}&step=${encodeURIComponent("bad step")}`, { "x-no-cache": "1" })).status).toBe(400);
  });

  it.each([
    ["from=2026-12-01&to=2026-12-02&granularity=day", "to"],
    ["from=2026-12-01&to=2026-12-08&granularity=week", "to"],
    ["from=2026-12-01&to=2027-01-12&granularity=month", "to"],
    ["from=2026-12-02&to=2026-12-01&granularity=week", "to"],
    ["from=2026-12-01&to=2026-12-07&granularity=year", "granularity"],
    ["from=12/01/2026&to=2026-12-07&granularity=week", "from"],
  ])("400 on %s", async (query, field) => {
    const response = await planning(query);
    expect(response.status).toBe(400);
    expect((await response.json()).errors.map((error: { field: string }) => error.field)).toContain(field);
  });

  it("caches 30 s per company + query + financial flag and is invalidated by an assignment write", async () => {
    const q = "from=2026-11-30&to=2026-12-06&granularity=week&asOf=2026-12-02";
    expect((await planning(q)).headers.get("x-planning-cache")).toBe("miss");
    expect((await planning(q)).headers.get("x-planning-cache")).toBe("hit");
    session.user = A.technician; // no projectFinancials → its own entry
    expect((await planning(q)).headers.get("x-planning-cache")).toBe("miss");
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(2);

    session.user = A.admin;
    const created = await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", body({ startDate: "2026-12-01", endDate: "2026-12-01" })), idParams(projectA));
    expect(created.status).toBe(201);
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(0);
    const fresh = await planning(q);
    expect(fresh.headers.get("x-planning-cache")).toBe("miss");
    expect((await fresh.json()).projects[0].assignedCountByBucket[1]).toBe(1);
  });

  it("a project status change invalidates the cache", async () => {
    const q = "from=2026-11-30&to=2026-12-06&granularity=week&asOf=2026-12-02";
    await planning(q);
    const { setProjectStatus } = await import("@/db/repository/project");
    const result = await setProjectStatus({ companyId: A.companyId, scope: A.scope, access: { userId: A.admin.id, role: "administrator", canManage: true }, id: projectA, to: "on_hold" } as never);
    expect(result.success).toBe(true);
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(0);
  });

  it("serves a 300-project / 60-person month view within budget, with indexed assignment and absence queries", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const users = await User.insertMany(
      Array.from({ length: 60 }, (_, index) => ({ name: `Worker ${index}`, email: `w${index}-${Date.now()}@alpha.test`, password: "x".repeat(20), companyId: A.companyId, role: "technician" }))
    );
    const projects = await mongoose.model("Project").insertMany(
      Array.from({ length: 300 }, (_, index) => ({
        companyId: A.companyId,
        number: `PRJ-P-${index}`,
        name: `Perf site ${index}`,
        clientId: client._id,
        status: index % 3 === 0 ? "planned" : "in_progress",
        startDate: new Date(Date.UTC(2026, 10, 1 + (index % 40))),
        endDate: new Date(Date.UTC(2027, 0, 1 + (index % 40))),
        createdBy: new mongoose.Types.ObjectId(A.admin.id),
      }))
    );
    await ProjectAssignment.insertMany(
      Array.from({ length: 3000 }, (_, index) => ({
        companyId: A.companyId,
        projectId: projects[index % 300]._id,
        userId: users[index % 60]._id,
        startDate: new Date(Date.UTC(2026, 10, 15 + (index % 45))),
        endDate: new Date(Date.UTC(2026, 10, 17 + (index % 45))),
        createdBy: new mongoose.Types.ObjectId(A.admin.id),
      }))
    );
    await AbsenceRequest.insertMany(
      Array.from({ length: 400 }, (_, index) => ({
        companyId: A.companyId,
        userId: users[index % 60]._id,
        type: "holiday",
        status: index % 2 ? "approved" : "pending",
        startDate: new Date(Date.UTC(2026, 10, 1 + (index % 60))),
        endDate: new Date(Date.UTC(2026, 10, 2 + (index % 60))),
        createdBy: users[index % 60]._id,
      }))
    );
    await Promise.all([ProjectAssignment.init(), AbsenceRequest.init()]);

    const windowStart = new Date("2026-11-30T00:00:00.000Z");
    const windowEnd = new Date("2027-01-10T00:00:00.000Z");
    const assignmentPlan = await expectIndexUsed(ProjectAssignment, { companyId: A.companyId, startDate: { $lte: windowEnd }, endDate: { $gte: windowStart }, deletedAt: null });
    expect(assignmentPlan.indexes.some((name) => name.startsWith("companyId_1"))).toBe(true);
    const absencePlan = await expectIndexUsed(AbsenceRequest, { companyId: A.companyId, status: { $in: ["pending", "approved"] }, startDate: { $lte: windowEnd }, endDate: { $gte: windowStart } });
    expect(absencePlan.indexes.some((name) => name.startsWith("companyId_1"))).toBe(true);
    await expectIndexUsed(ProjectAssignment, { companyId: A.companyId, userId: users[0]._id, startDate: { $lte: windowEnd }, endDate: { $gte: windowStart }, deletedAt: null });

    const started = performance.now();
    const response = await planning("from=2026-11-30&to=2027-01-10&granularity=month&asOf=2026-12-02", { "x-no-cache": "1" });
    const elapsed = performance.now() - started;
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.buckets).toHaveLength(42);
    expect(payload.projects.length).toBeGreaterThanOrEqual(300);
    expect(payload.people.length).toBeGreaterThanOrEqual(60);
    // In-memory MongoDB, cold: the API budget is 600 ms p95 under load (perf suite, T7); one call must stay well under it.
    expect(elapsed).toBeLessThan(2000);
  });
});
