/**
 * Client list 23 Dec 2026 §6, on the real repositories and an in-memory database:
 *  - cancelling a project removes what has not started, ends what is running today, keeps the past, frees the fleet,
 *    and a second run changes nothing; completing releases nothing;
 *  - projects cancelled before this fix no longer block anyone nor show future blocks;
 *  - PRJ-2026-006: a project created by hand (« Prospect », no dates in the week) is in the planning filter.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import CalendarEvent from "@/db/models/CalendarEvent";
import FleetAssignment from "@/db/models/FleetAssignment";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import WorkshopResource from "@/db/models/WorkshopResource";
import { loadPlanningBoard } from "@/db/repository/planner";
import { findPlanningConflicts } from "@/db/repository/planning-conflicts";
import { setProjectStatus } from "@/db/repository/project";
import { releaseProjectPlanning } from "@/db/repository/project-release";
import { businessToday } from "@/lib/calendar/view";
import { assignFleetResource } from "@/lib/fleet/assignments";
import { buildMyWork } from "@/lib/me/work";
import { addDays, dateToDay, dayToDate } from "@/lib/planning/constants";
import { makeAssignment, makeClient, makeProject, makeTask, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const oid = (value: unknown) => new mongoose.Types.ObjectId(String(value));
const today = businessToday();
const day = (offset: number) => addDays(today, offset);
const HOUR = 3600_000;
const SETTINGS = { dayStart: "08:00", dayEnd: "17:00", workingDays: [1, 2, 3, 4, 5, 6, 7] as Array<1 | 2 | 3 | 4 | 5 | 6 | 7> };

let A: Tenant;
let worker: string;
let projectId: string;
let van: string;
const admin = () => ({ userId: A.admin.id, role: "administrator", canManage: true });
const move = (to: "cancelled" | "completed") => setProjectStatus({ companyId: A.companyId, scope: A.scope, access: admin(), id: projectId, to });
const assign = async (from: number, to: number, project = projectId) =>
  String((await makeAssignment({ companyId: A.companyId, projectId: project, userId: worker, startDate: day(from), endDate: day(to), createdBy: A.admin.id } as never))._id);
const reserve = async (from: number, to: number, resource = van) =>
  String(
    (await CalendarEvent.create({ companyId: oid(A.companyId), title: "Van", type: "reservation", start: new Date(Date.now() + from * HOUR), end: new Date(Date.now() + to * HOUR), projectId: oid(projectId), resourceIds: [oid(resource)], resourceId: oid(resource), createdBy: oid(A.admin.id) }))._id
  );
const board = (from: string, to: string) => loadPlanningBoard({ companyId: oid(A.companyId), scope: A.scope, from, to, viewer: { userId: A.admin.id, canSeeTeamAbsences: true }, settings: SETTINGS } as never);

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Release");
  worker = String((await makeUser({ companyId: A.companyId, role: "technician", name: "Worker" }))._id);
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  projectId = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-R-1", status: "in_progress" }))._id);
  van = String((await WorkshopResource.create({ companyId: A.companyId, name: "Van", kind: "company_vehicle", createdBy: A.admin.id }))._id);
});

describe("cancelling a project", () => {
  it("removes the future, ends the running, keeps the past, frees the vehicle; twice is the same", async () => {
    const [past, running, future] = [await assign(-5, -2), await assign(-1, 5), await assign(3, 6)];
    const [pastBooking, runningBooking, futureBooking] = [await reserve(-48, -24), await reserve(-2, 30), await reserve(48, 72)];
    await assignFleetResource({ companyId: A.companyId, resourceId: van, target: "project", projectId, actorId: A.admin.id });
    await makeTask({ companyId: A.companyId, projectId, createdBy: A.admin.id, assigneeId: worker, title: "Pour" } as never);

    expect((await move("cancelled")).success).toBe(true);

    const rows = new Map((await ProjectAssignment.find({ projectId }).lean<Array<{ _id: unknown; endDate: Date; deletedAt: Date | null }>>()).map((row) => [String(row._id), row]));
    expect(dateToDay(rows.get(past)!.endDate)).toBe(day(-2));
    expect(dateToDay(rows.get(running)!.endDate)).toBe(today);
    expect([rows.get(past)!.deletedAt, rows.get(running)!.deletedAt]).toEqual([null, null]);
    expect(rows.get(future)!.deletedAt).toBeInstanceOf(Date);
    const events = new Map((await CalendarEvent.find({ projectId }).lean<Array<{ _id: unknown; end: Date; deletedAt?: Date | null }>>()).map((row) => [String(row._id), row]));
    expect(events.get(pastBooking)!.deletedAt ?? null).toBeNull();
    expect(events.get(runningBooking)!.deletedAt ?? null).toBeNull();
    expect(new Date(events.get(runningBooking)!.end).getTime()).toBeLessThanOrEqual(Date.now());
    expect(events.get(futureBooking)!.deletedAt).toBeInstanceOf(Date);
    expect((await WorkshopResource.findById(van).lean<{ currentAssignment: unknown }>())!.currentAssignment).toBeNull();
    expect((await FleetAssignment.findOne({ resourceId: van }).lean<{ to: Date | null }>())!.to).toBeInstanceOf(Date);
    expect(await Notification.countDocuments({ userId: worker, type: "assignment_cancelled" })).toBe(1);
    const audit = await AuditLog.find({ entityId: projectId, fieldName: "planningRelease" }).lean<Array<{ newValue: unknown }>>();
    expect(audit).toHaveLength(1);
    expect(audit[0].newValue).toMatchObject({ assignmentsRemoved: 1, assignmentsEnded: 1, bookingsRemoved: 1, bookingsEnded: 1, resourcesFreed: 1 });

    expect(await releaseProjectPlanning({ companyId: oid(A.companyId), projectId: oid(projectId), actorId: A.admin.id })).toEqual({ assignmentsRemoved: 0, assignmentsEnded: 0, bookingsRemoved: 0, bookingsEnded: 0, resourcesFreed: 0 });
    const work = await buildMyWork({ companyId: oid(A.companyId), userId: worker, from: day(-7), to: day(7), today, construction: true });
    expect(work.tasks).toEqual([]);
    expect(work.assignments.map((row) => row._id)).toEqual([past]);
    expect(await assignFleetResource({ companyId: A.companyId, resourceId: van, target: "project", projectId, actorId: A.admin.id })).toMatchObject({ success: false, status: 409 });
  });

  it("completing releases nothing (it can be reopened)", async () => {
    const future = await assign(3, 6);
    expect((await move("completed")).success).toBe(true);
    expect((await ProjectAssignment.findById(future).lean<{ deletedAt: Date | null }>())!.deletedAt).toBeNull();
  });

  it("a project cancelled before this fix blocks nobody and shows no future block; its past stays", async () => {
    await assign(-3, 4);
    await reserve(24, 26);
    await Project.updateOne({ _id: projectId }, { $set: { status: "cancelled", cancelledAt: new Date(Date.now() - 24 * HOUR) } });
    const start = dayToDate(day(1));
    const conflicts = await findPlanningConflicts({ companyId: oid(A.companyId), settings: SETTINGS, locale: "fr", candidate: { userIds: [worker], resourceIds: [van], vehicleId: null, intervals: [{ start, end: new Date(start.getTime() + 20 * HOUR) }] } });
    expect(conflicts).toEqual([]);
    const { blocks } = await board(day(-3), day(4));
    const days = [...new Set(blocks.filter((block) => block.projectId === projectId).map((block) => block.day))].sort();
    expect(days).toEqual([day(-3), day(-2), day(-1)]);
  });
});

describe("planning project filter (PRJ-2026-006)", () => {
  it("lists every open project, prospects and other dates included, newest first; not the closed ones", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const add = (number: string, status: string, startDate?: string) => makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number, status, ...(startDate ? { startDate, endDate: startDate } : {}) } as never);
    await add("PRJ-R-2", "planned", day(200));
    await add("PRJ-R-3", "completed");
    await add("PRJ-R-4", "cancelled");
    await add("PRJ-2026-006", "draft");
    expect((await board(today, day(6))).assignableProjects.map((row) => row.number)).toEqual(["PRJ-2026-006", "PRJ-R-2", "PRJ-R-1"]);
  });
});
