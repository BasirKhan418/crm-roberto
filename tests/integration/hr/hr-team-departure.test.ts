/**
 * Human resources (Roberto, 29 Dec 2026), through the real route handlers (session mocked): managers follow their own
 * team only, the hours of people without an account reach the project exactly once, one count of days everywhere, and
 * the departure of an employee (planning, access to this company only, things to return, nothing of the past changed).
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import CalendarEvent from "@/db/models/CalendarEvent";
import Company from "@/db/models/Company";
import Employee from "@/db/models/Employee";
import Notification from "@/db/models/Notification";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import RoleMatrix from "@/db/models/RoleMatrix";
import Team from "@/db/models/Team";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkShift from "@/db/models/WorkShift";
import WorkshopResource from "@/db/models/WorkshopResource";
import { runDeparturePass } from "@/db/repository/hr-departure";
import { approveShifts } from "@/db/repository/hr-time";
import { getProjectProfitability } from "@/db/repository/profitability";
import { businessToday } from "@/lib/calendar/view";
import type { EmployeeFile, HrDashboard, StaffTime } from "@/lib/hr/types";
import { addDays, dateToDay, dayToDate } from "@/lib/planning/constants";
import { makeAssignment, makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as daysRoute } from "@/app/api/absences/days/route";
import { GET as absencesRoute } from "@/app/api/absences/route";
import { GET as dashboardRoute } from "@/app/api/hr/dashboard/route";
import { POST as absenceRoute } from "@/app/api/hr/employees/[id]/absences/route";
import { PUT as costRateRoute } from "@/app/api/hr/employees/[id]/cost-rate/route";
import { POST as departureRoute } from "@/app/api/hr/employees/[id]/departure/route";
import { GET as fileRoute, PATCH as patchRoute } from "@/app/api/hr/employees/[id]/route";
import { PUT as scheduleRoute } from "@/app/api/hr/employees/[id]/schedule/route";
import { POST as createRoute } from "@/app/api/hr/employees/route";
import { DELETE as deleteShiftRoute, PUT as putShiftRoute } from "@/app/api/hr/time/[shiftId]/route";
import { POST as reopenRoute } from "@/app/api/hr/time/[shiftId]/reopen/route";
import { POST as approveRoute } from "@/app/api/hr/time/approve/route";
import { GET as exportRoute } from "@/app/api/hr/time/export/route";
import { GET as staffTimeRoute, POST as addShiftRoute } from "@/app/api/hr/time/route";
import { DELETE as deleteEntryRoute, PATCH as patchEntryRoute } from "@/app/api/time-entries/[id]/route";
import { GET as entriesRoute, POST as createEntryRoute } from "@/app/api/time-entries/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let ana: string;
let paul: string;
let project: string;

const DAY = "2026-12-01"; // Tuesday
const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
const get = (url: string) => new NextRequest(new URL(url, "http://localhost"));
const oid = (value: unknown) => new mongoose.Types.ObjectId(String(value));
async function as<T>(user: SessionUser, run: () => Promise<T>): Promise<T> {
  session.user = user;
  try {
    return await run();
  } finally {
    session.user = null;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ok(response: Response, status = 200): Promise<any> {
  const payload = await response.json();
  expect(response.status, JSON.stringify(payload)).toBe(status);
  return payload;
}
const create = async (body: Record<string, unknown>) => (await ok(await as(A.admin, () => createRoute(request("/x", "POST", body))), 201)).item._id as string;
const patch = (id: string, body: Record<string, unknown>) => as(A.admin, () => patchRoute(request("/x", "PATCH", body), params({ id })));
const file = async (id: string): Promise<EmployeeFile> => (await ok(await as(A.admin, () => fileRoute(get("/x"), params({ id }))))).item;
const staff = async (user: SessionUser, day = DAY): Promise<StaffTime> => (await ok(await as(user, () => staffTimeRoute(get(`/x?from=${day}&to=${day}`))))).item;
const shiftBody = (employeeId: string, over: Record<string, unknown> = {}) => ({ employeeId, date: DAY, start: "08:00", end: "16:37", breakMinutes: 30, projectId: project, ...over });
const addShift = (user: SessionUser, body: Record<string, unknown>) => as(user, () => addShiftRoute(request("/x", "POST", body)));
const newShift = async (employeeId: string, over: Record<string, unknown> = {}) => (await ok(await addShift(A.admin, shiftBody(employeeId, over)), 201)).item._id as string;
const approve = async (user: SessionUser, ids: string[], typedHours?: string) => (await ok(await as(user, () => approveRoute(request("/x", "POST", { ids, typedHours }))))).item;
const entries = () => TimeEntry.find({ projectId: project, deletedAt: null }).lean<Array<{ _id: unknown; hours: number; userId?: unknown; employeeId?: unknown }>>();
const depart = (id: string, body: Record<string, unknown>, user = A.admin) => as(user, () => departureRoute(request("/x", "POST", body), params({ id })));

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha HR team");
  B = await seedTenant("Beta HR team");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.businessCenter": true, "featureFlags.construction": true, "featureFlags.profitability": true } });
  await Promise.all([Employee.init(), WorkShift.init(), TimeEntry.init()]);
  const row = await makeUser({ companyId: A.companyId, role: "manager" });
  manager = { id: String(row._id), name: row.name as string, email: row.email as string, role: "manager", companyId: String(A.companyId) };
  const boss = await create({ firstName: "Max", lastName: "Boss", userId: manager.id });
  ana = await create({ firstName: "Ana", lastName: "Costa", userId: A.technician.id });
  paul = await create({ firstName: "Paul", lastName: "Weber", managerId: boss });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  project = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-T-1", name: "Roof", status: "in_progress", teamUserIds: [A.technician.id] }))._id);
});

describe("the hours a manager follows", () => {
  it("are those of their team, never their own; another person's do not exist for them", async () => {
    const [mine, foreign] = [await newShift(paul), await newShift(ana)];
    const seen = await staff(manager);
    expect([seen.teamOnly, seen.employees.map((row) => row.name), seen.shifts.map((row) => row._id)]).toEqual([true, ["Paul Weber"], [mine]]);
    expect((await staff(A.admin)).employees).toHaveLength(3);
    expect((await staff(A.admin)).teamOnly).toBe(false);
    const csv = await (await as(manager, () => exportRoute(get(`/x?from=${DAY}&to=${DAY}`)))).text();
    expect([csv.includes("Paul Weber"), csv.includes("Ana Costa")]).toEqual([true, false]);

    expect((await addShift(manager, shiftBody(ana, { start: "18:00", end: "19:00" }))).status).toBe(404);
    expect((await as(manager, () => putShiftRoute(request("/x", "PUT", shiftBody(ana)), params({ shiftId: foreign })))).status).toBe(404);
    expect((await as(manager, () => deleteShiftRoute(request("/x", "DELETE"), params({ shiftId: foreign })))).status).toBe(404);
    expect((await approve(manager, [foreign, mine])).approved).toBe(1);
    await approve(A.admin, [foreign]);
    expect((await as(manager, () => reopenRoute(request("/x", "POST"), params({ shiftId: foreign })))).status).toBe(404);
    const own = String((await Employee.findOne({ userId: manager.id }).lean<{ _id: unknown }>())?._id);
    expect((await addShift(manager, shiftBody(own))).status).toBe(404);
  });

  it("include the crew they lead, and everyone once their role has the permission", async () => {
    await Team.create({ companyId: A.companyId, name: "Roofers", leaderUserId: manager.id, memberUserIds: [A.technician.id], createdBy: A.admin.id });
    expect((await staff(manager)).employees.map((row) => row.name)).toEqual(["Ana Costa", "Paul Weber"]);
    await Team.deleteMany({});
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({ companyId: A.companyId, role: "manager", moduleKey: "hrTimeAll", permissions: { canView: true, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false }, updatedBy: A.admin.id });
    const all = await staff(manager);
    expect([all.teamOnly, all.employees.length]).toEqual([false, 3]);
  });
});

describe("approved hours of someone without an account", () => {
  it("reach the project to the minute, once, with their cost", async () => {
    await ok(await as(A.admin, () => costRateRoute(request("/x", "PUT", { hourlyCostRate: 30 }), params({ id: paul }))));
    const id = await newShift(paul); // 8 h 07
    const actor = { companyId: A.companyId, userId: A.admin.id };
    const both = await Promise.all([approveShifts(actor, { ids: [id] }, null), approveShifts(actor, { ids: [id] }, null)]);
    expect(both.reduce((sum, row) => sum + row.sent, 0)).toBe(1);
    expect(await approve(A.admin, [id])).toMatchObject({ approved: 0, sent: 0 });
    expect((await entries()).map((row) => [Math.round(row.hours * 60), row.userId ?? null, String(row.employeeId)])).toEqual([[487, null, paul]]);
    const money = await getProjectProfitability({ companyId: A.companyId, access: { userId: A.admin.id, role: "administrator", canManage: true }, id: project });
    expect(money).toMatchObject({ labourCost: 243.5, hoursWithoutRate: 0 }); // 487 min × 30 €/h
    const listed = (await ok(await as(A.admin, () => entriesRoute(get(`/x?projectId=${project}`))))).items as Array<{ userName: string; fromShift: boolean; editable: boolean }>;
    expect(listed).toMatchObject([{ userName: "Paul Weber", fromShift: true, editable: false }]);
  });

  it("stay the same hours when the account is linked later, and are taken back with the approval", async () => {
    const id = await newShift(paul);
    await approve(A.admin, [id]);
    const account = await makeUser({ companyId: A.companyId, role: "technician" });
    await ok(await patch(paul, { userId: String(account._id) }));
    expect((await entries()).map((row) => String(row.userId))).toEqual([String(account._id)]);
    await ok(await as(A.admin, () => reopenRoute(request("/x", "POST"), params({ shiftId: id }))));
    expect(await entries()).toEqual([]);
    await approve(A.admin, [id]);
    expect(await entries()).toHaveLength(1);
  });

  it("approved before this rule are offered again; a closed project loses nothing", async () => {
    const id = await newShift(paul);
    await WorkShift.updateOne({ _id: id }, { $set: { status: "approved" } });
    expect((await staff(A.admin)).waiting).toEqual([id]);
    expect(await approve(A.admin, [id])).toMatchObject({ approved: 0, sent: 1 });
    expect((await staff(A.admin)).waiting).toEqual([]);

    const late = await newShift(paul, { start: "18:00", end: "19:00", breakMinutes: 0 });
    await mongoose.model("Project").updateOne({ _id: project }, { $set: { status: "cancelled" } });
    const refused = await approve(A.admin, [late]);
    expect([refused.approved, refused.problems.length]).toEqual([0, 1]);
    expect((await WorkShift.findById(late).lean<{ status: string }>())?.status).toBe("submitted");
    expect(await entries()).toHaveLength(1);
  });
});

describe("hours typed by hand and clocked on the same day", () => {
  const type = (hours: number) => as(A.admin, () => createEntryRoute(request("/x", "POST", { projectId: project, userId: A.technician.id, date: DAY, hours })));
  const typed = () => TimeEntry.create({ companyId: A.companyId, projectId: project, userId: A.technician.id, date: dayToDate(DAY), hours: 4, createdBy: A.technician.id });
  const minutes = async () => (await entries()).map((row) => Math.round(row.hours * 60)).sort((a, b) => a - b);

  it("are settled by the approver: both, only the clock-in, or only the typed ones", async () => {
    for (const [choice, expected, sent] of [["add", [240, 487], 1], ["replace", [487], 1], ["keep", [240], 0]] as const) {
      await Promise.all([TimeEntry.deleteMany({}), WorkShift.deleteMany({})]);
      await typed();
      const id = await newShift(ana);
      expect(await approve(A.admin, [id])).toMatchObject({ approved: 0, conflicts: [{ _id: id, minutes: 487, typedMinutes: 240, project: "PRJ-T-1 · Roof" }] });
      expect(await approve(A.admin, [id], choice), choice).toMatchObject({ approved: 1, sent, conflicts: [] });
      expect(await minutes(), choice).toEqual(expected);
      expect((await staff(A.admin)).waiting, choice).toEqual([]);
    }
  });

  it("cannot be typed after the clock-in brought them, nor changed outside it", async () => {
    await approve(A.admin, [await newShift(ana)]);
    expect((await type(2)).status).toBe(409);
    const [entry] = await entries();
    const target = params({ id: String(entry._id) });
    expect((await as(A.admin, () => patchEntryRoute(request("/x", "PATCH", { hours: 1 }), target))).status).toBe(409);
    expect((await as(A.admin, () => deleteEntryRoute(request("/x", "DELETE"), target))).status).toBe(409);
    expect(await minutes()).toEqual([487]);
  });
});

describe("the days of an absence", () => {
  it("are the same on every screen: own week and public holidays", async () => {
    // Monday 21 → Friday 25 June 2027, the 23rd is the national holiday; Ana works Monday, Wednesday and Thursday.
    const span = { startDate: "2027-06-21", endDate: "2027-06-25" };
    const count = async () => (await ok(await as(A.technician, () => daysRoute(get(`/x?startDate=${span.startDate}&endDate=${span.endDate}`))))).days;
    expect(await count()).toBe(4);
    const row = (day: number) => ({ day, start: "08:00", end: "16:30", breakMinutes: 30 });
    await ok(await as(A.admin, () => scheduleRoute(request("/x", "PUT", { schedule: [row(1), row(3), row(4)] }), params({ id: ana }))));
    expect(await count()).toBe(2);
    await ok(await as(A.admin, () => absenceRoute(request("/x", "POST", { type: "holiday", ...span }), params({ id: ana }))), 201);
    expect((await file(ana)).absences).toMatchObject([{ workingDays: 2 }]);
    expect((await ok(await as(A.admin, () => absencesRoute(get("/api/absences?scope=team"))))).items).toMatchObject([{ workingDays: 2 }]);
    const { leaveDays } = await import("@/lib/hr/time");
    const { memberCalendars } = await import("@/db/repository/work-calendar");
    expect(leaveDays(span, (await memberCalendars(A.companyId, [A.technician.id]))(A.technician.id), { from: "2027-01-01", to: "2027-12-31" })).toBe(2);
    expect((await as(A.technician, () => daysRoute(get(`/x?startDate=${span.startDate}&endDate=${span.endDate}&userId=${manager.id}`)))).status).toBe(403);
  });
});

describe("a departure", () => {
  const today = businessToday();
  const day = (offset: number) => addDays(today, offset);
  const lastDay = day(3);
  const nextMorning = () => new Date(Date.parse(`${day(4)}T08:00:00Z`));
  const account = (id = A.technician.id) => User.findById(id).lean<{ account_status?: string }>();
  const assign = async (from: number, to: number) => String((await makeAssignment({ companyId: A.companyId, projectId: project, userId: A.technician.id, startDate: day(from), endDate: day(to), createdBy: A.admin.id } as never))._id);
  const assignment = (id: string) => ProjectAssignment.findById(id).lean<{ endDate: Date; deletedAt?: Date | null }>();

  it("frees the planning after the last day, then closes the access to this company only; cancelling puts it back", async () => {
    // The same person also works for company B, with another account row.
    const elsewhere = await User.findOne({ _id: B.technician.id }).lean<{ account_status?: string }>();
    const [past, running, future] = [await assign(-5, -2), await assign(-1, 8), await assign(6, 9)];
    const event = await CalendarEvent.create({ companyId: A.companyId, title: "Visit", type: "appointment", start: new Date(Date.parse(`${day(6)}T09:00:00Z`)), end: new Date(Date.parse(`${day(6)}T10:00:00Z`)), attendeeUserIds: [oid(A.technician.id), oid(manager.id)], createdBy: oid(A.admin.id) });
    await CalendarEvent.create({ companyId: A.companyId, title: "Weekly meeting", type: "appointment", start: new Date(Date.parse(`${day(-6)}T09:00:00Z`)), end: new Date(Date.parse(`${day(-6)}T10:00:00Z`)), recurrence: { frequency: "weekly", interval: 1, until: null }, attendeeUserIds: [oid(A.technician.id)], createdBy: oid(A.admin.id) });
    const team = await Team.create({ companyId: A.companyId, name: "Roofers", leaderUserId: A.technician.id, memberUserIds: [A.technician.id, manager.id], createdBy: A.admin.id });
    await ok(await as(A.admin, () => absenceRoute(request("/x", "POST", { type: "holiday", startDate: day(20), endDate: day(22) }), params({ id: ana }))), 201);
    const old = await AbsenceRequest.create({ companyId: A.companyId, userId: A.technician.id, type: "holiday", startDate: dayToDate(day(-30)), endDate: dayToDate(day(-28)), status: "approved", createdBy: A.technician.id });

    await ok(await depart(ana, { action: "record", lastDay }));
    expect(dateToDay((await assignment(past))!.endDate)).toBe(day(-2));
    expect(dateToDay((await assignment(running))!.endDate)).toBe(lastDay);
    expect((await assignment(future))!.deletedAt).toBeInstanceOf(Date);
    expect((await CalendarEvent.findById(event._id).lean<{ attendeeUserIds: unknown[] }>())!.attendeeUserIds.map(String)).toEqual([manager.id]);
    expect((await AbsenceRequest.findById(old._id).lean<{ status: string }>())!.status).toBe("approved");
    const planned = (await file(ana)).departure!;
    expect(planned).toMatchObject({ lastDay, started: true, access: { state: "planned" }, planning: { events: 1, absences: 1 } });
    expect(planned.planning.gaps).toHaveLength(2);
    expect(planned.follow.events.map((row) => row.label)).toEqual(["Weekly meeting"]);
    // Until the last day nothing is closed.
    expect(await runDeparturePass(new Date())).toEqual({ done: 0, failed: 0 });
    expect((await account())?.account_status).not.toBe("suspended");

    expect(await runDeparturePass(nextMorning())).toEqual({ done: 1, failed: 0 });
    expect(await runDeparturePass(nextMorning())).toEqual({ done: 0, failed: 0 });
    expect((await account())?.account_status).toBe("suspended");
    expect((await User.findById(B.technician.id).lean<{ account_status?: string }>())?.account_status).toBe(elsewhere?.account_status);
    expect((await Team.findById(team._id).lean<{ memberUserIds: unknown[]; leaderUserId: unknown }>())!).toMatchObject({ leaderUserId: null });
    expect(await Notification.countDocuments({ userId: A.admin.id, type: "hr_deadline" })).toBe(1);

    await ok(await depart(ana, { action: "cancel" }));
    expect((await account())?.account_status).toBe("active");
    expect(dateToDay((await assignment(running))!.endDate)).toBe(day(8));
    expect((await assignment(future))!.deletedAt ?? null).toBeNull();
    expect((await CalendarEvent.findById(event._id).lean<{ attendeeUserIds: unknown[] }>())!.attendeeUserIds).toHaveLength(2);
    expect(String((await Team.findById(team._id).lean<{ leaderUserId: unknown }>())!.leaderUserId)).toBe(A.technician.id);
    expect(await AbsenceRequest.countDocuments({ userId: A.technician.id, status: "approved" })).toBe(2);
    expect((await file(ana)).departure).toBeNull();
  });

  it("changing the date gives back the days in between", async () => {
    const running = await assign(-1, 20);
    await ok(await depart(ana, { action: "record", lastDay }));
    await ok(await depart(ana, { action: "record", lastDay: day(10) }));
    expect(dateToDay((await assignment(running))!.endDate)).toBe(day(10));
    await ok(await depart(ana, { action: "record", lastDay: day(5) }));
    expect(dateToDay((await assignment(running))!.endDate)).toBe(day(5));
  });

  it("closes the access at once for a past day, and never locks a company out", async () => {
    await ok(await depart(ana, { action: "record", lastDay: day(-1) }));
    expect((await account())?.account_status).toBe("suspended");
    // The owner stays in; nobody records their own departure; HR without the administrator role does not close an administrator.
    const second = await makeUser({ companyId: A.companyId, role: "administrator" });
    const other: SessionUser = { ...A.admin, id: String(second._id), email: second.email as string };
    const owner = await create({ firstName: "Olga", lastName: "Owner", userId: A.admin.id });
    expect((await depart(owner, { action: "record", lastDay: day(-1) })).status).toBe(400);
    await ok(await depart(owner, { action: "record", lastDay: day(-1) }, other));
    expect((await file(owner)).departure?.access).toMatchObject({ state: "blocked", blocked: "owner" });
    expect((await depart(owner, { action: "close_access" }, other)).status).toBe(409);
    expect((await account(A.admin.id))?.account_status).not.toBe("suspended");
    expect((await ok(await as(A.admin, () => dashboardRoute()))).item as HrDashboard).toMatchObject({ departures: expect.arrayContaining([expect.objectContaining({ employeeId: owner, access: "blocked" })]) });
  });

  it("follows what has to be returned, equipment included", async () => {
    const van = await WorkshopResource.create({ companyId: A.companyId, name: "Van 3", kind: "company_vehicle", assignedUserIds: [A.technician.id], createdBy: A.admin.id });
    await ok(await depart(ana, { action: "record", lastDay }));
    const items = async () => (await file(ana)).departure!.items;
    expect((await items()).map((row) => row.label ?? row.kind)).toEqual(["Van 3", "keys", "devices", "clothing", "cards"]);
    const [resource, keys] = await items();
    await ok(await depart(ana, { action: "item", itemId: resource._id, status: "returned" }));
    expect((await WorkshopResource.findById(van._id).lean<{ assignedUserIds: unknown[] }>())!.assignedUserIds).toEqual([]);
    await ok(await depart(ana, { action: "item", itemId: keys._id, status: "missing", note: "Lost in May" }));
    await ok(await depart(ana, { action: "add_item", label: "Site badge" }));
    expect((await items()).map((row) => [row.label ?? row.kind, row.status])).toEqual([["Van 3", "returned"], ["keys", "missing"], ["devices", "pending"], ["clothing", "pending"], ["cards", "pending"], ["Site badge", "pending"]]);
    expect((await depart(ana, { action: "record", lastDay }, B.admin)).status).toBe(404);
    expect((await depart(ana, { action: "record", lastDay }, manager)).status).toBe(403);
  });
});
