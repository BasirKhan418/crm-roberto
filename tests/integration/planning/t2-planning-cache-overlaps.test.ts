/**
 * M05/T2 through the real route handlers (session mocked):
 *  - planning cache invalidation (x-planning-cache) by every absence transition (create, approve, reject, cancel) and
 *    by assignment PATCH / DELETE: the next GET is a miss AND shows the change; only the writer's company is dropped;
 *    rejected / cancelled absences never reach the planning;
 *  - double bookings (Universal Planning P05): adjacent days allowed, overlapping days refused (409 naming every
 *    conflicting assignment), other hours of the same day allowed with a warning, PATCH into / out of an overlap;
 *  - absence overlap 409 table: pending / approved block, adjacent days and rejected / cancelled do not, half days of
 *    the same date still overlap, re-request after cancel / reject.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import Company from "@/db/models/Company";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import { memoryPlanningCacheSize, planningCacheKey, writePlanningCache } from "@/lib/planning/cache";
import { makeAbsence, makeAssignment, makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as planningRoute } from "@/app/api/planning/route";
import { POST as createAbsenceRoute } from "@/app/api/absences/route";
import { POST as approveRoute } from "@/app/api/absences/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/absences/[id]/reject/route";
import { POST as cancelRoute } from "@/app/api/absences/[id]/cancel/route";
import { POST as createAssignmentRoute } from "@/app/api/projects/[id]/assignments/route";
import { DELETE as deleteAssignmentRoute, PATCH as patchAssignmentRoute } from "@/app/api/projects/[id]/assignments/[assignmentId]/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let projectA: string;
let otherProjectA: string;

const WEEK = "from=2026-12-07&to=2026-12-13&granularity=week&asOf=2026-12-09";
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const pairParams = (id: string, assignmentId: string) => ({ params: Promise.resolve({ id, assignmentId }) });

type PlanningPayload = {
  people: Array<{ id: string; availabilityByBucket: string[]; absenceStatusByBucket: (string | null)[]; assignmentsByBucket: string[][] }>;
  totals: { absentToday: number; assignedEmployees: number; availableToday: number };
};

async function planning(as: SessionUser = A.admin): Promise<{ cache: string | null; body: PlanningPayload }> {
  const previous = session.user;
  session.user = as;
  const response = await planningRoute(new NextRequest(new URL(`/api/planning?${WEEK}`, "http://localhost")));
  session.user = previous;
  expect(response.status).toBe(200);
  return { cache: response.headers.get("x-planning-cache"), body: (await response.json()) as PlanningPayload };
}

const personOf = (body: PlanningPayload, userId: string) => body.people.find((row) => row.id === userId)!;

async function warm(): Promise<void> {
  await planning();
  expect((await planning()).cache).toBe("hit");
}

async function requestAbsence(as: SessionUser, body: Record<string, unknown>) {
  session.user = as;
  return createAbsenceRoute(request("/api/absences", "POST", { type: "holiday", reason: "Congé", ...body }));
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha T2 Planning");
  B = await seedTenant("Beta T2 Planning");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  const user = await makeUser({ companyId: A.companyId, role: "manager" });
  manager = { id: String(user._id), name: user.name as string, email: user.email as string, role: "manager", companyId: String(A.companyId) };
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-A-1", name: "Chantier Église", status: "in_progress", startDate: new Date("2026-11-01"), endDate: new Date("2027-01-31") }))._id);
  otherProjectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-A-2", name: "Other site", status: "planned", startDate: new Date("2026-11-01"), endDate: new Date("2027-01-31") }))._id);
  session.user = A.admin;
});

describe("planning cache invalidation through the routes", () => {
  it("a pending request: miss, shown as pending, availability unchanged", async () => {
    await warm();
    expect((await requestAbsence(A.technician, { startDate: "2026-12-08", endDate: "2026-12-10" })).status).toBe(201);
    const after = await planning();
    expect(after.cache).toBe("miss");
    const person = personOf(after.body, A.technician.id);
    expect(person.absenceStatusByBucket.slice(0, 5)).toEqual([null, "pending", "pending", "pending", null]);
    expect(person.availabilityByBucket.slice(0, 5)).toEqual(["available", "available", "available", "available", "available"]);
  });

  it("approval: miss, then the absent days and today's totals reflect it; the next GET is a hit again", async () => {
    const created = await (await requestAbsence(A.technician, { startDate: "2026-12-08", endDate: "2026-12-10", halfDayEnd: true })).json();
    await warm();
    expect(personOf((await planning()).body, A.technician.id).availabilityByBucket[2]).toBe("available");
    session.user = manager;
    expect((await approveRoute(request(`/api/absences/${created.item._id}/approve`, "POST", {}), idParams(created.item._id))).status).toBe(200);
    const after = await planning();
    expect(after.cache).toBe("miss");
    const person = personOf(after.body, A.technician.id);
    expect(person.availabilityByBucket.slice(0, 5)).toEqual(["available", "absent", "absent", "partial", "available"]);
    expect(person.absenceStatusByBucket.slice(1, 4)).toEqual(["approved", "approved", "approved"]);
    expect(after.body.totals.absentToday).toBeGreaterThanOrEqual(1);
    expect((await planning()).cache).toBe("hit");
  });

  it("drops the entries of every caller (with and without projectFinancials) and keeps other companies' entries", async () => {
    const created = await (await requestAbsence(A.technician, { startDate: "2026-12-09", endDate: "2026-12-09" })).json();
    await planning(A.admin);
    await planning(A.technician);
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(2);
    const betaKey = planningCacheKey(String(B.companyId), { probe: "beta" });
    await writePlanningCache(betaKey, { beta: true });
    session.user = manager;
    await approveRoute(request(`/api/absences/${created.item._id}/approve`, "POST", {}), idParams(created.item._id));
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(0);
    expect(memoryPlanningCacheSize(String(B.companyId))).toBe(1);
    expect((await planning(A.technician)).cache).toBe("miss");
  });

  it("rejection: miss, and the rejected request disappears from the planning", async () => {
    const created = await (await requestAbsence(A.technician, { startDate: "2026-12-08", endDate: "2026-12-08" })).json();
    await warm();
    expect(personOf((await planning()).body, A.technician.id).absenceStatusByBucket[1]).toBe("pending");
    session.user = manager;
    expect((await rejectRoute(request(`/api/absences/${created.item._id}/reject`, "POST", { note: "Rush week" }), idParams(created.item._id))).status).toBe(200);
    const after = await planning();
    expect(after.cache).toBe("miss");
    const person = personOf(after.body, A.technician.id);
    expect(person.absenceStatusByBucket.every((status) => status === null)).toBe(true);
    expect(person.availabilityByBucket.every((state) => state === "available")).toBe(true);
  });

  it("cancelling an approved absence (manager, with a note): miss, the person is available again", async () => {
    const created = await (await requestAbsence(A.technician, { startDate: "2026-12-09", endDate: "2026-12-11" })).json();
    session.user = manager;
    await approveRoute(request(`/api/absences/${created.item._id}/approve`, "POST", {}), idParams(created.item._id));
    await warm();
    expect(personOf((await planning()).body, A.technician.id).availabilityByBucket[2]).toBe("absent");
    session.user = manager;
    expect((await cancelRoute(request(`/api/absences/${created.item._id}/cancel`, "POST", { note: "Plans changed" }), idParams(created.item._id))).status).toBe(200);
    const after = await planning();
    expect(after.cache).toBe("miss");
    expect(personOf(after.body, A.technician.id).availabilityByBucket.slice(2, 5)).toEqual(["available", "available", "available"]);
  });

  it("the owner cancelling their pending request: miss, no pending marker left", async () => {
    const created = await (await requestAbsence(A.technician, { startDate: "2026-12-12", endDate: "2026-12-13" })).json();
    await warm();
    session.user = A.technician;
    expect((await cancelRoute(request(`/api/absences/${created.item._id}/cancel`, "POST", {}), idParams(created.item._id))).status).toBe(200);
    const after = await planning();
    expect(after.cache).toBe("miss");
    expect(personOf(after.body, A.technician.id).absenceStatusByBucket.slice(5)).toEqual([null, null]);
  });

  it("a refused transition (409) leaves the cache warm", async () => {
    const row = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "rejected", startDate: "2026-12-08", endDate: "2026-12-08" });
    await warm();
    session.user = manager;
    expect((await approveRoute(request(`/api/absences/${row._id}/approve`, "POST", {}), idParams(String(row._id)))).status).toBe(409);
    expect((await planning()).cache).toBe("hit");
  });

  it("assignment PATCH and DELETE: miss and the new dates / removal are shown", async () => {
    const created = await (await createAssignmentRoute(request(`/api/projects/${projectA}/assignments`, "POST", { userId: A.technician.id, startDate: "2026-12-07", endDate: "2026-12-08" }), idParams(projectA))).json();
    const id = created.item._id as string;
    await warm();
    expect((await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "PATCH", { endDate: "2026-12-10" }), pairParams(projectA, id))).status).toBe(200);
    let after = await planning();
    expect(after.cache).toBe("miss");
    expect(personOf(after.body, A.technician.id).availabilityByBucket.slice(0, 5)).toEqual(["assigned", "assigned", "assigned", "assigned", "available"]);
    expect((await planning()).cache).toBe("hit");
    expect((await deleteAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "DELETE"), pairParams(projectA, id))).status).toBe(200);
    after = await planning();
    expect(after.cache).toBe("miss");
    expect(personOf(after.body, A.technician.id).assignmentsByBucket.every((projects) => projects.length === 0)).toBe(true);
  });

  it("rejected and cancelled absences written directly are never loaded by the planning", async () => {
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "rejected", startDate: "2026-12-07", endDate: "2026-12-09" });
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "cancelled", startDate: "2026-12-10", endDate: "2026-12-13" });
    const person = personOf((await planning()).body, A.technician.id);
    expect(person.absenceStatusByBucket.every((status) => status === null)).toBe(true);
    expect(person.availabilityByBucket.every((state) => state === "available")).toBe(true);
  });
});

describe("double bookings (Universal Planning P05: refused at overlapping hours, informative warning otherwise)", () => {
  const send = async (projectId: string, body: Record<string, unknown>) => {
    session.user = A.admin;
    return createAssignmentRoute(request(`/api/projects/${projectId}/assignments`, "POST", { userId: A.technician.id, ...body }), idParams(projectId));
  };
  const post = async (projectId: string, body: Record<string, unknown>) => {
    const response = await send(projectId, body);
    expect(response.status).toBe(201);
    return (await response.json()) as { item: { _id: string }; warnings: Array<{ code: string; assignmentId: string; startDate: string; endDate: string }> };
  };
  const refused = async (projectId: string, body: Record<string, unknown>) => {
    const response = await send(projectId, body);
    expect(response.status).toBe(409);
    const payload = (await response.json()) as { message: string; conflicts: Array<{ resourceType: string; resourceId: string; source: string; sourceId: string }> };
    expect(payload.message).toBe("__i18n__:planner.errors.conflict");
    return payload.conflicts;
  };

  it.each([
    ["the day before the existing one (adjacent, no overlap)", "2026-12-07", "2026-12-09"],
    ["the day after the existing one (adjacent, no overlap)", "2026-12-16", "2026-12-20"],
  ])("on another site %s → 201 without warning", async (_label, startDate, endDate) => {
    await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-15" });
    expect((await post(projectA, { startDate, endDate })).warnings).toEqual([]);
  });

  it.each([
    ["ending on its first day (same-day boundary)", "2026-12-01", "2026-12-10"],
    ["starting on its last day (same-day boundary)", "2026-12-15", "2026-12-15"],
    ["inside it", "2026-12-11", "2026-12-12"],
    ["around it", "2026-12-01", "2026-12-31"],
  ])("on another site %s → 409 naming the existing assignment, nothing saved", async (_label, startDate, endDate) => {
    const existing = await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-15" });
    const conflicts = await refused(projectA, { startDate, endDate });
    expect(conflicts).toEqual([expect.objectContaining({ resourceType: "person", resourceId: A.technician.id, source: "assignment", sourceId: String(existing._id) })]);
    expect(await ProjectAssignment.countDocuments({ projectId: projectA })).toBe(0);
  });

  it("the same day at other hours → 201 with an informative warning", async () => {
    const existing = await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-10", startTime: "07:00" });
    await ProjectAssignment.updateOne({ _id: existing._id }, { $set: { endTime: "11:00" } });
    const { warnings } = await post(projectA, { startDate: "2026-12-10", endDate: "2026-12-10", startTime: "13:00", endTime: "16:00" });
    expect(warnings).toEqual([expect.objectContaining({ code: "double_booked", assignmentId: String(existing._id) })]);
  });

  it("a deleted assignment, another person or another company's records never block", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-10", deletedAt: new Date() });
    await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.admin.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-10" });
    expect((await post(projectA, { startDate: "2026-12-10", endDate: "2026-12-10" })).warnings).toEqual([]);
  });

  it("the same person twice on the same site at the same hours is refused too", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-10" });
    expect(await refused(projectA, { startDate: "2026-12-10", endDate: "2026-12-10" })).toHaveLength(1);
  });

  it("lists every overlapping assignment", async () => {
    const first = await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-08", endDate: "2026-12-08" });
    const second = await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-11", endDate: "2026-12-12" });
    const conflicts = await refused(projectA, { startDate: "2026-12-07", endDate: "2026-12-11" });
    expect([...new Set(conflicts.map((conflict) => conflict.sourceId))].sort()).toEqual([String(first._id), String(second._id)].sort());
  });

  it("PATCH into an overlap is refused (the assignment keeps its dates), out of it is accepted", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: otherProjectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-20", endDate: "2026-12-21" });
    const { item, warnings } = await post(projectA, { startDate: "2026-12-07", endDate: "2026-12-08" });
    expect(warnings).toEqual([]);
    const into = await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${item._id}`, "PATCH", { endDate: "2026-12-20" }), pairParams(projectA, item._id));
    expect(into.status).toBe(409);
    expect((await ProjectAssignment.findById(item._id).lean<{ endDate: Date }>())!.endDate.toISOString().slice(0, 10)).toBe("2026-12-08");
    const out = await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${item._id}`, "PATCH", { endDate: "2026-12-19" }), pairParams(projectA, item._id));
    expect(out.status).toBe(200);
    expect((await out.json()).warnings).toEqual([]);
  });
});

describe("absence overlap (409 absence_overlap)", () => {
  it.each([
    ["pending, same days", "pending", "2026-12-14", "2026-12-18", "2026-12-14", "2026-12-18", 409],
    ["approved, last day shared", "approved", "2026-12-14", "2026-12-18", "2026-12-18", "2026-12-22", 409],
    ["approved, first day shared", "approved", "2026-12-14", "2026-12-18", "2026-12-10", "2026-12-14", 409],
    ["approved, the day after (adjacent)", "approved", "2026-12-14", "2026-12-18", "2026-12-19", "2026-12-20", 201],
    ["pending, the day before (adjacent)", "pending", "2026-12-14", "2026-12-18", "2026-12-12", "2026-12-13", 201],
    ["rejected, same days", "rejected", "2026-12-14", "2026-12-18", "2026-12-14", "2026-12-18", 201],
    ["cancelled, same days", "cancelled", "2026-12-14", "2026-12-18", "2026-12-14", "2026-12-18", 201],
    ["across the year boundary", "approved", "2026-12-28", "2027-01-03", "2027-01-01", "2027-01-02", 409],
    ["leap day", "approved", "2028-02-28", "2028-02-29", "2028-02-29", "2028-03-01", 409],
  ] as const)("existing %s → %i", async (_label, status, existingStart, existingEnd, startDate, endDate, code) => {
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status, startDate: existingStart, endDate: existingEnd });
    const response = await requestAbsence(A.technician, { startDate, endDate });
    expect(response.status).toBe(code);
    if (code === 409) expect(await response.json()).toMatchObject({ code: "absence_overlap", message: "__i18n__:absences.errors.overlap" });
  });

  it("two half days of the same date still overlap (one request per day and person)", async () => {
    expect((await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-14", halfDayStart: true })).status).toBe(201);
    expect((await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-14", halfDayEnd: true })).status).toBe(409);
  });

  it("the same days can be requested again after a cancel or a reject", async () => {
    const first = await (await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-15" })).json();
    expect((await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-15" })).status).toBe(409);
    session.user = A.technician;
    expect((await cancelRoute(request(`/api/absences/${first.item._id}/cancel`, "POST", {}), idParams(first.item._id))).status).toBe(200);
    const second = await (await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-15" })).json();
    session.user = manager;
    expect((await rejectRoute(request(`/api/absences/${second.item._id}/reject`, "POST", {}), idParams(second.item._id))).status).toBe(200);
    expect((await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-15" })).status).toBe(201);
    expect(await AbsenceRequest.countDocuments({ companyId: A.companyId, userId: A.technician.id })).toBe(3);
  });

  it("another company's absence on the same days never blocks (and never leaks)", async () => {
    await makeAbsence({ companyId: B.companyId, userId: B.technician.id, status: "approved", startDate: "2026-12-14", endDate: "2026-12-18" });
    const response = await requestAbsence(A.technician, { startDate: "2026-12-14", endDate: "2026-12-18" });
    expect(response.status).toBe(201);
    expect(JSON.stringify(await response.json())).not.toContain(String(B.companyId));
  });
});
