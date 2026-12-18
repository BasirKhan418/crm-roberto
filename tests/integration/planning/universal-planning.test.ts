/**
 * Universal Planning spec (18 Dec 2026) + Fleet & equipment, through the real route handlers (session mocked), on a
 * company WITHOUT the Construction module (Planning, Absences and the Internal Agenda are part of the Business Center):
 *  - P07: the planner opens (board, former /api/planning);
 *  - P04 / P05: one booking of two people + one equipment; the same person / equipment at overlapping hours → 409
 *    with the conflicts; the same person the same day at other hours → 201;
 *  - A03: an approved absence blocks the person (409) until it is cancelled; a half day only blocks its half;
 *  - A04: colleagues see « Unavailable », managers the type;
 *  - A01 / A02: an internal event needs no client or project, is only in the Internal sources, blocks when asked, and
 *    never reaches the ICS (Google / Outlook) feed;
 *  - fleet: equipment in maintenance cannot be booked; a deadline reminder is sent once; lists stay per company.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import { runFleetDeadlinePass } from "@/lib/fleet/deadline-pass";
import { makeAbsence, makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as cancelAbsenceRoute } from "@/app/api/absences/[id]/cancel/route";
import { GET as calendarRoute, POST as createEventRoute } from "@/app/api/calendar/route";
import { POST as feedTokenRoute } from "@/app/api/calendar/feed-token/route";
import { GET as icsRoute } from "@/app/api/calendar/ics/[token]/route";
import { GET as fleetRoute } from "@/app/api/fleet/route";
import { GET as boardRoute } from "@/app/api/planning/board/route";
import { POST as createBookingRoute } from "@/app/api/planning/bookings/route";
import { GET as legacyPlanningRoute } from "@/app/api/planning/route";
import { POST as createResourceRoute } from "@/app/api/workshop/resources/route";
import { PATCH as patchResourceRoute } from "@/app/api/workshop/resources/[id]/route";

let A: Tenant;
let B: Tenant;
let colleague: SessionUser;
let worker: SessionUser;
let projectA: string;

// A far-future working week (Mon 1 → Fri 5 March 2027).
const MON = "2027-03-01";
const TUE = "2027-03-02";
const WED = "2027-03-03";
const THU = "2027-03-04";
const FRI = "2027-03-05";

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

async function as<T>(user: SessionUser, run: () => Promise<T>): Promise<T> {
  const previous = session.user;
  session.user = user;
  try {
    return await run();
  } finally {
    session.user = previous;
  }
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

type Block = { kind: string; userIds: string[]; resourceIds: string[]; batchId: string | null; day: string; absenceType?: string | null; recordId: string };

async function board(user: SessionUser, from = MON, to = FRI): Promise<{ blocks: Block[]; people: Array<{ id: string }> }> {
  const response = await as(user, () => boardRoute(new NextRequest(new URL(`/api/planning/board?from=${from}&to=${to}`, "http://localhost"))));
  expect(response.status).toBe(200);
  return (await response.json()) as { blocks: Block[]; people: Array<{ id: string }> };
}

async function book(user: SessionUser, body: Record<string, unknown>) {
  return as(user, () => createBookingRoute(request("/api/planning/bookings", "POST", body)));
}

async function createResource(user: SessionUser, body: Record<string, unknown>): Promise<string> {
  const response = await as(user, () => createResourceRoute(request("/api/workshop/resources", "POST", body)));
  const payload = await json(response);
  expect(response.status, JSON.stringify(payload)).toBe(201);
  return String((payload.item as { _id?: string; id?: string })._id ?? (payload.item as { id: string }).id);
}

const conflictsOf = async (response: Response) => ((await json(response)).conflicts ?? []) as Array<{ resourceType: string; resourceId: string; source: string }>;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Universal Planning");
  B = await seedTenant("Beta Universal Planning");
  // P07 / user decision « unlock for all »: no Construction module on either company.
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": false, "featureFlags.businessCenter": true } });
  const standard = await makeUser({ companyId: A.companyId, role: "standard_user" });
  colleague = { id: String(standard._id), name: standard.name as string, email: standard.email as string, role: "standard_user", companyId: String(A.companyId) };
  const second = await makeUser({ companyId: A.companyId, role: "technician" });
  worker = { id: String(second._id), name: second.name as string, email: second.email as string, role: "technician", companyId: String(A.companyId) };
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-U-1", name: "Office move", status: "in_progress", startDate: new Date("2027-02-01"), endDate: new Date("2027-04-30") }))._id);
});

describe("P07: every sector opens the planner", () => {
  it("a company without the Construction module reads the board and the former planning", async () => {
    const result = await board(A.admin);
    expect(result.people.map((person) => person.id)).toEqual(expect.arrayContaining([A.admin.id, A.technician.id, worker.id]));
    const legacy = await as(A.admin, () => legacyPlanningRoute(new NextRequest(new URL(`/api/planning?from=${MON}&to=${FRI}&granularity=week`, "http://localhost"))));
    expect(legacy.status).toBe(200);
  });
});

describe("P04 / P05: bookings and double bookings", () => {
  it("refuses the same person at overlapping hours, accepts other hours of the same day", async () => {
    expect((await book(A.admin, { projectId: projectA, userIds: [A.technician.id], startDate: MON, endDate: MON, startTime: "08:00", endTime: "12:00" })).status).toBe(201);
    const refused = await book(A.admin, { projectId: projectA, userIds: [A.technician.id], startDate: MON, endDate: MON, startTime: "10:00", endTime: "14:00" });
    expect(refused.status).toBe(409);
    expect(await conflictsOf(refused)).toEqual([expect.objectContaining({ resourceType: "person", resourceId: A.technician.id, source: "assignment" })]);
    expect((await book(A.admin, { projectId: projectA, userIds: [A.technician.id], startDate: MON, endDate: MON, startTime: "13:00", endTime: "16:00" })).status).toBe(201);
    const blocks = (await board(A.admin)).blocks.filter((block) => block.kind === "assignment" && block.userIds.includes(A.technician.id));
    expect(blocks).toHaveLength(2);
  });

  it("one booking of two people + one equipment shows under each of them, and the equipment is then taken", async () => {
    const lift = await createResource(A.admin, { name: "Mini excavator", kind: "machine", reference: "EX-01" });
    const created = await book(A.admin, { projectId: projectA, userIds: [A.technician.id, worker.id], resourceIds: [lift], startDate: TUE, endDate: TUE, startTime: "08:00", endTime: "16:00", intervention: "Earthworks" });
    const payload = await json(created);
    expect(created.status, JSON.stringify(payload)).toBe(201);
    expect(payload.assignmentIds).toHaveLength(2);
    expect(payload.reservationId).toBeTruthy();

    const batch = (await board(A.admin)).blocks.filter((block) => block.batchId === payload.batchId);
    expect(batch.filter((block) => block.kind === "assignment").flatMap((block) => block.userIds).sort()).toEqual([A.technician.id, worker.id].sort());
    expect(batch.some((block) => block.resourceIds.includes(lift))).toBe(true);

    const taken = await book(A.admin, { resourceIds: [lift], startDate: TUE, endDate: TUE, startTime: "15:00", endTime: "17:00" });
    expect(taken.status).toBe(409);
    expect(await conflictsOf(taken)).toEqual([expect.objectContaining({ resourceType: "resource", resourceId: lift })]);
    expect((await book(A.admin, { resourceIds: [lift], startDate: WED, endDate: WED, startTime: "08:00", endTime: "10:00" })).status).toBe(201);
  });
});

describe("A03 / A04: absences block, privacy", () => {
  it("an approved absence blocks the person until it is cancelled; colleagues only see « Unavailable »", async () => {
    const absence = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, createdBy: A.technician.id, type: "sickness", status: "approved", startDate: WED, endDate: WED, reason: "Flu" });
    const refused = await book(A.admin, { projectId: projectA, userIds: [A.technician.id], startDate: WED, endDate: WED });
    expect(refused.status).toBe(409);
    expect(await conflictsOf(refused)).toEqual([expect.objectContaining({ resourceType: "person", resourceId: A.technician.id, source: "absence" })]);

    const ofTechnician = (blocks: Block[]) => blocks.filter((block) => block.kind === "absence" && block.userIds.includes(A.technician.id));
    expect(ofTechnician((await board(A.admin)).blocks).map((block) => block.absenceType)).toEqual(["sickness"]);
    expect(ofTechnician((await board(colleague)).blocks).map((block) => block.absenceType ?? null)).toEqual([null]);
    // The reason never leaves the absences module.
    expect(JSON.stringify(await board(colleague))).not.toContain("Flu");
    expect(JSON.stringify(await board(A.admin))).not.toContain("Flu");

    const cancelled = await as(A.admin, () => cancelAbsenceRoute(request(`/api/absences/${absence._id}/cancel`, "POST", { note: "Back at work" }), idParams(String(absence._id))));
    expect(cancelled.status).toBe(200);
    expect(ofTechnician((await board(A.admin)).blocks)).toEqual([]);
    expect((await book(A.admin, { projectId: projectA, userIds: [A.technician.id], startDate: WED, endDate: WED })).status).toBe(201);
  });

  it("a half day (afternoon off) only blocks its half", async () => {
    await makeAbsence({ companyId: A.companyId, userId: worker.id, createdBy: worker.id, type: "holiday", status: "approved", startDate: THU, endDate: THU, halfDayStart: true });
    expect((await book(A.admin, { projectId: projectA, userIds: [worker.id], startDate: THU, endDate: THU, startTime: "08:00", endTime: "11:00" })).status).toBe(201);
    expect((await book(A.admin, { projectId: projectA, userIds: [worker.id], startDate: THU, endDate: THU, startTime: "14:00", endTime: "16:00" })).status).toBe(409);
  });

  it("a pending absence never blocks", async () => {
    await makeAbsence({ companyId: A.companyId, userId: worker.id, createdBy: worker.id, type: "holiday", status: "pending", startDate: FRI, endDate: FRI });
    expect((await book(A.admin, { projectId: projectA, userIds: [worker.id], startDate: FRI, endDate: FRI })).status).toBe(201);
  });
});

describe("A01 / A02: internal events", () => {
  async function createInternal(body: Record<string, unknown>) {
    return as(A.admin, () => createEventRoute(request("/api/calendar", "POST", { scope: "internal", category: "meeting", start: `${MON}T09:00:00.000Z`, end: `${MON}T10:00:00.000Z`, ...body })));
  }

  it("needs no client or project, lives in the Internal sources only, blocks when asked, never reaches the ICS feed", async () => {
    const created = await createInternal({ title: "Team meeting", attendeeUserIds: [A.technician.id], blocksAvailability: true });
    const payload = await json(created);
    expect(created.status, JSON.stringify(payload)).toBe(201);
    const eventId = String((payload.item as { _id: string })._id);

    const feed = async (query: string) => {
      const response = await as(A.admin, () => calendarRoute(new NextRequest(new URL(`/api/calendar?from=${MON}T00:00:00.000Z&to=${TUE}T00:00:00.000Z${query}`, "http://localhost"))));
      expect(response.status).toBe(200);
      return ((await response.json()) as { items: Array<{ id: string; source: string }> }).items;
    };
    expect((await feed("")).map((item) => item.id)).not.toContain(`internal_event-${eventId}`);
    expect((await feed("&sources=internal_event")).map((item) => item.id)).toContain(`internal_event-${eventId}`);

    // Blocks the attendee in Planning (10:00–11:00 Luxembourg).
    const refused = await book(A.admin, { projectId: projectA, userIds: [A.technician.id], startDate: MON, endDate: MON, startTime: "10:00", endTime: "12:00" });
    expect(refused.status).toBe(409);
    expect(await conflictsOf(refused)).toEqual([expect.objectContaining({ resourceType: "person", resourceId: A.technician.id, source: "internal_event" })]);
    expect((await board(A.admin)).blocks.some((block) => block.kind === "internal" && block.recordId === eventId)).toBe(true);

    // The Google / Outlook feed is unchanged: General sources only.
    const issued = await as(A.admin, () => feedTokenRoute(request("/api/calendar/feed-token", "POST", {})));
    expect(issued.status).toBe(201);
    const url = String(((await issued.json()) as { item: { url: string } }).item.url);
    const token = url.split("/").pop()!.replace(/\.ics$/, "");
    const ics = await icsRoute(new NextRequest(new URL(`/api/calendar/ics/${token}`, "http://localhost")), { params: Promise.resolve({ token }) });
    expect(ics.status).toBe(200);
    expect(await ics.text()).not.toContain("Team meeting");
  });

  it("refuses garage fields on an internal event", async () => {
    const lift = await createResource(A.admin, { name: "Lift 1", kind: "lift" });
    expect((await createInternal({ title: "Training", resourceIds: [lift] })).status).toBe(400);
  });
});

describe("fleet & equipment", () => {
  it("equipment in maintenance cannot be booked; available again, it can", async () => {
    const van = await createResource(A.admin, { name: "Renault Master", kind: "company_vehicle", reference: "LU-1234" });
    const patch = (body: Record<string, unknown>) => as(A.admin, () => patchResourceRoute(request(`/api/workshop/resources/${van}`, "PATCH", body), idParams(van)));
    expect((await patch({ status: "maintenance" })).status).toBe(200);
    const refused = await book(A.admin, { resourceIds: [van], startDate: MON, endDate: MON, startTime: "08:00", endTime: "10:00" });
    expect(refused.status).toBe(409);
    expect(await conflictsOf(refused)).toEqual([expect.objectContaining({ resourceType: "resource", resourceId: van, source: "fleet_status" })]);
    expect((await patch({ status: "available" })).status).toBe(200);
    expect((await book(A.admin, { resourceIds: [van], startDate: MON, endDate: MON, startTime: "08:00", endTime: "10:00" })).status).toBe(201);
  });

  it("a deadline reminder is sent once to the assigned employee", async () => {
    const now = new Date();
    const due = new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
    const van = await createResource(A.admin, { name: "Ford Transit", kind: "company_vehicle", assignedUserIds: [A.technician.id], deadlines: [{ kind: "inspection", dueDate: due, leadDays: 30 }] });
    const first = await runFleetDeadlinePass(now);
    expect(first.notified).toBeGreaterThanOrEqual(1);
    await runFleetDeadlinePass(now);
    const sent = await Notification.find({ userId: A.technician.id, type: "fleet_deadline" }).lean<Array<{ link?: string }>>();
    expect(sent).toHaveLength(1);
    expect(sent[0].link).toBe(`/fleet/${van}`);
  });

  it("lists and bookings stay inside each company", async () => {
    const van = await createResource(A.admin, { name: "Alpha van", kind: "company_vehicle" });
    const listB = await as(B.admin, () => fleetRoute(new NextRequest(new URL("/api/fleet", "http://localhost"))));
    expect(listB.status).toBe(200);
    expect(JSON.stringify(await listB.json())).not.toContain("Alpha van");
    const foreign = await book(B.admin, { resourceIds: [van], startDate: MON, endDate: MON, startTime: "08:00", endTime: "10:00" });
    expect([400, 404]).toContain(foreign.status);
    expect((await board(B.admin)).people.map((person) => person.id)).not.toContain(A.technician.id);
  });
});
