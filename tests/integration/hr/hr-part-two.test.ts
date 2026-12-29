/**
 * Human resources, second part (29 Dec 2026), through the real route handlers (session mocked): pay and administrative
 * data stay confidential, leave balances, clock-ins and timesheets (hours reach the project once), expense claims in the
 * Expenses module, payslips told to the employee, and the separation of companies.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import Employee from "@/db/models/Employee";
import Expense from "@/db/models/Expense";
import ExpenseAttachment from "@/db/models/ExpenseAttachment";
import Notification from "@/db/models/Notification";
import RoleMatrix from "@/db/models/RoleMatrix";
import TimeEntry from "@/db/models/TimeEntry";
import WorkShift from "@/db/models/WorkShift";
import { approveShifts, clock, getOwnTime, getStaffTime } from "@/db/repository/hr-time";
import { businessToday } from "@/lib/calendar/view";
import { runHrDeadlinePass } from "@/lib/hr/deadline-pass";
import type { EmployeeFile, HrDashboard, StaffTime } from "@/lib/hr/types";
import { getStorageDriver } from "@/lib/storage/driver";
import { makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as dashboardRoute } from "@/app/api/hr/dashboard/route";
import { POST as createRoute } from "@/app/api/hr/employees/route";
import { GET as fileRoute } from "@/app/api/hr/employees/[id]/route";
import { POST as absenceRoute } from "@/app/api/hr/employees/[id]/absences/route";
import { PUT as adminRoute } from "@/app/api/hr/employees/[id]/admin/route";
import { POST as documentRoute } from "@/app/api/hr/employees/[id]/documents/route";
import { POST as uploadUrlRoute } from "@/app/api/hr/employees/[id]/documents/upload-url/route";
import { PUT as leaveRoute } from "@/app/api/hr/employees/[id]/leave/route";
import { DELETE as deletePayRoute, PUT as putPayRoute } from "@/app/api/hr/employees/[id]/pay/[payId]/route";
import { POST as payRoute } from "@/app/api/hr/employees/[id]/pay/route";
import { PUT as scheduleRoute } from "@/app/api/hr/employees/[id]/schedule/route";
import { GET as categoriesRoute, POST as claimRoute } from "@/app/api/hr/me/expenses/route";
import { POST as receiptUrlRoute } from "@/app/api/hr/me/expenses/upload-url/route";
import { GET as ownRoute } from "@/app/api/hr/me/route";
import { GET as ownTimeRoute, POST as clockRoute } from "@/app/api/hr/me/time/route";
import { GET as payslipsRoute } from "@/app/api/hr/payslips/route";
import { POST as approveRoute } from "@/app/api/hr/time/approve/route";
import { GET as exportRoute } from "@/app/api/hr/time/export/route";
import { GET as staffTimeRoute, POST as addShiftRoute } from "@/app/api/hr/time/route";
import { DELETE as deleteShiftRoute, PUT as putShiftRoute } from "@/app/api/hr/time/[shiftId]/route";
import { POST as reopenRoute } from "@/app/api/hr/time/[shiftId]/reopen/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let ana: string;
let boss: string;
let project: string;
let storageDir: string;
const previousDir = process.env.LOCAL_STORAGE_DIR;

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
const get = (url: string) => new NextRequest(new URL(url, "http://localhost"));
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
const create = async (user: SessionUser, body: Record<string, unknown>) => (await ok(await as(user, () => createRoute(request("/x", "POST", body))), 201)).item._id as string;
const file = async (id = ana): Promise<EmployeeFile> => (await ok(await as(A.admin, () => fileRoute(get("/x"), params({ id }))))).item;
const own = async (): Promise<EmployeeFile> => (await ok(await as(A.technician, () => ownRoute()))).item;
const staff = async (user: SessionUser, from: string, to: string): Promise<StaffTime> => (await ok(await as(user, () => staffTimeRoute(get(`/x?from=${from}&to=${to}`))))).item;
const addShift = (user: SessionUser, body: Record<string, unknown>) => as(user, () => addShiftRoute(request("/x", "POST", { employeeId: ana, breakMinutes: 30, ...body })));
const approve = async (user: SessionUser, ids: string[], typedHours?: string) => (await ok(await as(user, () => approveRoute(request("/x", "POST", { ids, typedHours }))))).item;

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "hr2-test-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (previousDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = previousDir;
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha HR two");
  B = await seedTenant("Beta HR two");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.businessCenter": true, "featureFlags.expenses": true } });
  await Promise.all([Employee.init(), WorkShift.init()]);
  const row = await makeUser({ companyId: A.companyId, role: "manager" });
  manager = { id: String(row._id), name: row.name as string, email: row.email as string, role: "manager", companyId: String(A.companyId) };
  ana = await create(A.admin, { firstName: "Ana", lastName: "Costa", userId: A.technician.id });
  // The manager follows the hours of the people of their team: « Responsable » in the file.
  boss = await create(A.admin, { firstName: "Max", lastName: "Boss", userId: manager.id });
  await Employee.updateOne({ _id: ana }, { $set: { managerId: boss } });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  project = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-HR-1", name: "Roof", status: "in_progress", teamUserIds: [A.technician.id] }))._id);
});

describe("pay and administrative data", () => {
  it("keeps the salary history, for HR with the confidential permission and for the person", async () => {
    const add = async (body: Record<string, unknown>) => (await ok(await as(A.admin, () => payRoute(request("/x", "POST", body), params({ id: ana }))), 201)).item._id as string;
    const old = await add({ kind: "salary", amount: "2 800,00", period: "month", startsOn: "2025-01-01" });
    await add({ kind: "salary", amount: "3100.50", period: "month", startsOn: "2026-01-01", notes: "asked for more" });
    await add({ kind: "bonus", label: "Year end", amount: 500, period: "once", startsOn: "2026-12-01" });
    await ok(await as(A.admin, () => adminRoute(request("/x", "PUT", { taxClass: "1a", iban: "LU28 0019 4006 4475 0000", ademRegistered: true, ademMeasure: "cie", permitExpiresOn: "2027-01-10" }), params({ id: ana }))));

    const mine = await own();
    expect(mine.pay?.map((item) => item.amountCents)).toEqual([50000, 310050, 280000]);
    expect(mine.admin).toMatchObject({ taxClass: "1a", iban: "LU280019400644750000", ademMeasure: "cie", permitExpiresOn: "2027-01-10" });
    expect(JSON.stringify(mine)).not.toContain("asked for more");

    // HR without the confidential permission: neither the pay nor the tax data, and no way to write them.
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({ companyId: A.companyId, role: "manager", moduleKey: "hr", permissions: { canView: true, canCreate: true, canEdit: true, canDelete: true, canExport: true, canManage: true }, updatedBy: A.admin.id });
    const seen = (await ok(await as(manager, () => fileRoute(get("/x"), params({ id: ana }))))).item as EmployeeFile;
    expect([seen.pay, seen.admin]).toEqual([null, null]);
    expect(JSON.stringify(seen)).not.toMatch(/310050|LU2800/);
    expect((await as(manager, () => payRoute(request("/x", "POST", { kind: "salary", amount: 1, period: "month", startsOn: "2026-01-01" }), params({ id: ana })))).status).toBe(403);
    expect((await as(manager, () => adminRoute(request("/x", "PUT", { taxClass: "1" }), params({ id: ana })))).status).toBe(403);
    // No amount, no account number in the audit log.
    expect(JSON.stringify(await AuditLog.find({ entityType: "employee" }).lean())).not.toMatch(/310050|LU2800/);

    await ok(await as(A.admin, () => putPayRoute(request("/x", "PUT", { kind: "salary", amount: 2900, period: "month", startsOn: "2025-01-01" }), params({ id: ana, payId: old }))));
    expect((await as(B.admin, () => deletePayRoute(request("/x", "DELETE"), params({ id: ana, payId: old })))).status).toBe(404);
    await ok(await as(A.admin, () => deletePayRoute(request("/x", "DELETE"), params({ id: ana, payId: old }))));
    expect((await file()).pay).toHaveLength(2);
  });

  it("reminds of a permit that expires: HR and the person, once", async () => {
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await ok(await as(A.admin, () => adminRoute(request("/x", "PUT", { permitExpiresOn: soon, ademUntil: soon }), params({ id: ana }))));
    expect(await runHrDeadlinePass()).toEqual({ notified: 2, failed: 0 });
    expect(await runHrDeadlinePass()).toEqual({ notified: 0, failed: 0 });
    expect(await Notification.countDocuments({ type: "hr_deadline", userId: A.technician.id })).toBe(1);
    expect(await Notification.countDocuments({ type: "hr_deadline", userId: A.admin.id })).toBe(2);
    const board = (await ok(await as(A.admin, () => dashboardRoute()))).item as HrDashboard;
    expect(board.deadlines.map((row) => row.kind).sort()).toEqual(["adem_end", "permit"]);
  });
});

describe("leave", () => {
  it("counts the days left, with what was carried over", async () => {
    const year = Number(businessToday().slice(0, 4));
    expect((await file()).leave).toMatchObject({ year, days: 26, carryOver: 0, taken: 0, left: 26, isDefault: true });
    await ok(await as(A.admin, () => leaveRoute(request("/x", "PUT", { year, days: 28, carryOver: 3.5 }), params({ id: ana }))));
    // A full week of July (no public holiday).
    const monday = [...Array(7)].map((_, index) => `${year}-07-${String(6 + index).padStart(2, "0")}`).find((day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1) as string;
    const friday = new Date(Date.parse(monday) + 4 * 86_400_000).toISOString().slice(0, 10);
    await ok(await as(A.admin, () => absenceRoute(request("/x", "POST", { type: "holiday", startDate: monday, endDate: friday }), params({ id: ana }))), 201);
    expect((await own()).leave).toMatchObject({ days: 28, carryOver: 3.5, taken: 5, left: 26.5, isDefault: false });
  });
});

describe("working hours", () => {
  const actor = () => ({ companyId: A.companyId, userId: A.technician.id, role: "technician" });
  const person = () => ({ _id: ana, name: "Ana Costa" });
  const at = (time: string) => new Date(`2026-12-01T${time}:00Z`); // Tuesday, Luxembourg = UTC + 1

  it("clocks in, breaks and out, each step once", async () => {
    const step = (action: "in" | "break_start" | "break_end" | "out", time: string, projectId?: string) => clock(actor(), person(), { action, projectId }, at(time));
    expect((await step("out", "07:00")).success).toBe(false);
    // Two phones at the same moment: one clock-in.
    const both = await Promise.all([step("in", "07:00", project), step("in", "07:00", project)]);
    expect(both.filter((result) => result.success)).toHaveLength(1);
    expect((await step("break_end", "10:00")).success).toBe(false);
    expect((await step("break_start", "11:00")).success).toBe(true);
    expect((await step("break_start", "11:05")).success).toBe(false);
    expect((await step("break_end", "11:30")).success).toBe(true);
    expect((await step("out", "16:30")).success).toBe(true);
    const time = await getOwnTime(A.companyId, ana, { from: "2026-12-01", to: "2026-12-01" }, at("20:00"));
    expect(time.open).toBeNull();
    expect(time.shifts).toMatchObject([{ start: "08:00", end: "17:30", workedMinutes: 540, pausedMinutes: 30, status: "submitted", project: { _id: project } }]);
    expect(time.totals).toMatchObject({ worked: 540, expected: 480, overtime: 60 });
  });

  it("shows the same planned hours to the employee and to HR all day, without a negative difference in the morning", async () => {
    // The planned hours start with the first clock-in: Monday 30 November was not clocked at all.
    const week = { from: "2026-11-30", to: "2026-12-06" };
    const check = async (time: string, expected: Record<string, unknown>) => {
      const mine = (await getOwnTime(A.companyId, ana, week, at(time))).totals;
      const seen = (await getStaffTime(A.companyId, week, null, at(time))).employees.find((row) => row._id === ana)?.totals;
      const { days: _days, ...sums } = mine;
      void _days;
      expect(seen).toEqual(sums);
      expect(mine).toMatchObject(expected);
    };
    await clock(actor(), person(), { action: "in" }, at("06:30"));
    await check("06:31", { worked: 1, expected: 480, difference: 0, remaining: 479 });
    await clock(actor(), person(), { action: "break_start" }, at("11:00"));
    await clock(actor(), person(), { action: "break_end" }, at("11:30"));
    await clock(actor(), person(), { action: "out" }, at("15:00"));
    await check("16:00", { worked: 480, expected: 480, difference: 0, remaining: null, overtime: 0 });
  });

  it("changes the project during the day, for all the hours or from now on", async () => {
    const second = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: (await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id, number: "PRJ-HR-3", name: "Terrace", status: "in_progress", teamUserIds: [A.technician.id] }))._id);
    const step = (input: Record<string, unknown>, time: string) => clock(actor(), person(), input as never, at(time));
    expect((await step({ action: "project", projectId: second }, "06:00")).success).toBe(false);
    await step({ action: "in", projectId: project }, "06:30");
    expect((await step({ action: "project", projectId: "0123456789abcdef01234567", from: "start" }, "06:40")).success).toBe(false);
    expect((await step({ action: "project", projectId: second, from: "start" }, "07:00")).success).toBe(true);
    expect((await getOwnTime(A.companyId, ana, { from: "2026-12-01", to: "2026-12-01" }, at("07:00"))).shifts).toMatchObject([{ start: "07:30", project: { _id: second }, status: "open" }]);
    // At noon, on a break: the morning stays on the second project, the afternoon goes to the first.
    await step({ action: "break_start" }, "11:00");
    expect((await step({ action: "project", projectId: project, from: "now" }, "11:30")).success).toBe(true);
    expect((await step({ action: "out" }, "15:00")).success).toBe(true);
    const day = await getOwnTime(A.companyId, ana, { from: "2026-12-01", to: "2026-12-01" }, at("16:00"));
    expect(day.shifts.map((row) => [row.start, row.end, row.project?._id, row.workedMinutes])).toEqual([["12:30", "16:00", project, 210], ["07:30", "12:30", second, 270]]);
  });

  it("keeps the hours of a clocked break when HR corrects something else", async () => {
    await clock(actor(), person(), { action: "in" }, at("06:30"));
    await clock(actor(), person(), { action: "break_start" }, at("11:00"));
    await clock(actor(), person(), { action: "break_end" }, at("11:30"));
    const id = ((await clock(actor(), person(), { action: "out" }, at("15:00"))) as { data: { _id: string } }).data._id;
    const change = async (body: Record<string, unknown>) => {
      await ok(await as(manager, () => putShiftRoute(request("/x", "PUT", { employeeId: ana, date: "2026-12-01", start: "07:30", end: "16:00", ...body }), params({ shiftId: id }))));
      return (await getOwnTime(A.companyId, ana, { from: "2026-12-01", to: "2026-12-01" }, at("16:00"))).shifts[0];
    };
    expect(await change({ breakMinutes: 30, note: "Roof" })).toMatchObject({ pausedMinutes: 30, workedMinutes: 480, breaks: [{ start: "2026-12-01T11:00:00.000Z", end: "2026-12-01T11:30:00.000Z" }] });
    expect(await change({ breakMinutes: 45 })).toMatchObject({ pausedMinutes: 45, workedMinutes: 465, breaks: [] });
  });

  it("works through the self route only for one's own file, on projects one can see", async () => {
    const hidden = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: (await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id, number: "PRJ-HR-2", name: "Secret" }))._id);
    const post = (user: SessionUser, body: Record<string, unknown>) => as(user, () => clockRoute(request("/x", "POST", body)));
    expect((await post(A.admin, { action: "in" })).status).toBe(404);
    expect((await post(A.technician, { action: "in", projectId: hidden })).status).toBe(400);
    await ok(await post(A.technician, { action: "in", projectId: project, employeeId: "0123456789abcdef01234567" }));
    const today = businessToday();
    expect((await ok(await as(A.technician, () => ownTimeRoute(get(`/x?from=${today}&to=${today}`))))).item.open).toMatchObject({ employeeId: ana, status: "open" });
    expect((await as(A.technician, () => staffTimeRoute(get(`/x?from=${today}&to=${today}`)))).status).toBe(403);
  });

  it("adds approved hours to the project once, and takes them back", async () => {
    const id = (await ok(await addShift(manager, { date: "2026-12-01", start: "08:00", end: "17:05", projectId: project }), 201)).item._id as string;
    expect((await addShift(manager, { date: "2026-12-01", start: "17:00", end: "18:00" })).status).toBe(409);
    // Approved twice at the same moment.
    const results = await Promise.all([approveShifts({ companyId: A.companyId, userId: A.admin.id, role: "administrator" } as never, { ids: [id] }, null), approveShifts({ companyId: A.companyId, userId: manager.id, role: "manager" } as never, { ids: [id] }, null)]);
    expect(results.reduce((sum, row) => sum + row.approved, 0)).toBe(1);
    const entries = () => TimeEntry.find({ companyId: A.companyId, projectId: project, deletedAt: null }).lean<Array<{ hours: number; userId: unknown }>>();
    expect((await entries()).map((row) => [row.hours, String(row.userId)])).toEqual([[515 / 60, A.technician.id]]);
    const body = { employeeId: ana, date: "2026-12-01", start: "08:00", end: "12:00", breakMinutes: 30, projectId: project };
    expect((await as(manager, () => putShiftRoute(request("/x", "PUT", body), params({ shiftId: id })))).status).toBe(409);
    expect((await as(manager, () => deleteShiftRoute(request("/x", "DELETE"), params({ shiftId: id })))).status).toBe(409);
    await ok(await as(manager, () => reopenRoute(request("/x", "POST"), params({ shiftId: id }))));
    expect(await entries()).toEqual([]);
    await ok(await as(manager, () => putShiftRoute(request("/x", "PUT", body), params({ shiftId: id }))));
    // Hours already typed on the project that day: the manager is asked, nothing is approved or dropped silently.
    await TimeEntry.create({ companyId: A.companyId, projectId: project, userId: A.technician.id, date: new Date("2026-12-01T00:00:00Z"), hours: 4, createdBy: A.technician.id });
    expect(await approve(manager, [id])).toMatchObject({ approved: 0, sent: 0, conflicts: [{ _id: id, minutes: 210, typedMinutes: 240 }] });
    expect((await approve(manager, [id], "replace")).sent).toBe(1);
    expect((await entries()).map((row) => row.hours)).toEqual([3.5]);
  });

  it("shows managers the hours per person, project and customer, and exports them", async () => {
    expect((await as(A.admin, () => createRoute(request("/x", "POST", { firstName: "Marc" })))).status).toBe(400);
    const other = await create(A.admin, { firstName: "Marc", lastName: "Weber", managerId: boss });
    await ok(await addShift(manager, { date: "2026-12-01", start: "08:00", end: "16:30", projectId: project }), 201);
    await ok(await as(manager, () => addShiftRoute(request("/x", "POST", { employeeId: other, date: "2026-12-01", start: "22:00", end: "02:00", breakMinutes: 0 }))), 201);
    await ok(await as(A.admin, () => scheduleRoute(request("/x", "PUT", { schedule: [{ day: 2, start: "08:00", end: "12:00", breakMinutes: 0 }] }), params({ id: ana }))));
    const time = await staff(manager, "2026-12-01", "2026-12-01");
    expect(time.employees.map((row) => [row.name, row.totals.worked, row.totals.expected, row.totals.overtime, row.toApprove])).toEqual([["Ana Costa", 480, 240, 240, 1], ["Marc Weber", 240, 480, 0, 1]]);
    expect(time.projects.map((row) => [row.project?.label ?? null, Boolean(row.project?.client), row.minutes])).toEqual([["PRJ-HR-1 · Roof", true, 480], [null, false, 240]]);
    expect((await ok(await as(manager, () => dashboardRoute()), 403)).success).toBe(false);
    const csv = await as(manager, () => exportRoute(get("/x?from=2026-12-01&to=2026-12-01")));
    expect(csv.status).toBe(200);
    expect(await csv.text()).toMatch(/E-001.*Ana Costa.*2026-12-01.*08:00.*16:30/);
    // Another company sees nothing and approves nothing.
    expect((await staff(B.admin, "2026-12-01", "2026-12-01")).employees).toEqual([]);
    expect((await approve(B.admin, time.shifts.map((row) => row._id))).approved).toBe(0);
  });
});

describe("expense claims and payslips", () => {
  const put = async (storageKey: string, type: string) => getStorageDriver().putObject({ key: storageKey, body: Buffer.from("%PDF-1.4 receipt"), contentType: type });

  it("a claim is a draft expense with its receipt, followed until it is reimbursed", async () => {
    const categories = (await ok(await as(A.technician, () => categoriesRoute()))).items as Array<{ _id: string; fr: string }>;
    expect(categories.map((row) => row.fr)).toContain("Carburant");
    const meta = { fileName: "taxi.pdf", mimeType: "application/pdf" };
    const signed = (await ok(await as(A.technician, () => receiptUrlRoute(request("/x", "POST", { ...meta, size: 20 }))))).item as { storageKey: string };
    const body = { date: "2026-12-10", amount: "24,99", vatRate: "17", categoryId: categories[0]._id, description: "Taxi to the site", projectId: project, receipt: { storageKey: signed.storageKey, ...meta } };
    const claim = (data: Record<string, unknown>) => as(A.technician, () => claimRoute(request("/x", "POST", data)));
    // No file yet: nothing is created.
    expect((await claim(body)).status).toBe(400);
    expect(await Expense.countDocuments({})).toBe(0);
    await put(signed.storageKey, "application/pdf");
    const id = (await ok(await claim(body), 201)).item._id as string;
    expect((await claim(body)).status).toBe(409);

    const row = await Expense.findById(id).lean<Record<string, unknown>>();
    expect(row).toMatchObject({ status: "draft", paymentStatus: "unpaid", amountInclVatCents: 2499, notes: "Ana Costa — Taxi to the site", projectId: project });
    expect((row?.amountExclVatCents as number) + (row?.vatAmountCents as number)).toBe(2499);
    expect(await ExpenseAttachment.countDocuments({ expenseId: id })).toBe(1);
    expect(await Notification.countDocuments({ type: "hr_expense_submitted", userId: A.admin.id, link: `/expenses/${id}` })).toBe(1);
    expect((await own()).claims).toMatchObject([{ _id: id, amountCents: 2499, status: "submitted" }]);
    await Expense.updateOne({ _id: id }, { $set: { status: "active" } });
    expect((await file()).claims?.[0].status).toBe("approved");
    await Expense.updateOne({ _id: id }, { $set: { paymentStatus: "paid" } });
    expect((await own()).claims?.[0].status).toBe("reimbursed");

    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.expenses": false } });
    expect((await own()).claims).toBeNull();
    expect((await claim(body)).status).toBe(403);
  });

  it("a payslip is filed for its month and the employee is told", async () => {
    const meta = { fileName: "E-001.pdf", mimeType: "application/pdf" };
    const signed = (await ok(await as(A.admin, () => uploadUrlRoute(request("/x", "POST", { ...meta, size: 20 }), params({ id: ana }))))).item as { storageKey: string };
    await put(signed.storageKey, "application/pdf");
    await ok(await as(A.admin, () => documentRoute(request("/x", "POST", { storageKey: signed.storageKey, ...meta, category: "payslip", period: "2026-12", confidential: true, visibleToEmployee: true }), params({ id: ana }))), 201);
    expect((await own()).documents).toMatchObject([{ category: "payslip", period: "2026-12" }]);
    // Sending the same month again: HR is told who already has one; nobody else may ask.
    const sent = (user: SessionUser, month: string) => as(user, () => payslipsRoute(get(`/x?month=${month}`)));
    expect((await ok(await sent(A.admin, "2026-12"))).items).toEqual([ana]);
    expect((await ok(await sent(A.admin, "2026-11"))).items).toEqual([]);
    expect((await ok(await sent(B.admin, "2026-12"))).items).toEqual([]);
    expect([(await sent(manager, "2026-12")).status, (await sent(A.technician, "2026-12")).status, (await sent(A.admin, "2026-13")).status]).toEqual([403, 403, 400]);
    expect(await Notification.find({ type: "hr_document_shared" }).lean()).toMatchObject([{ link: "/my-hr" }]);
    expect(String((await Notification.findOne({ type: "hr_document_shared" }).lean<{ userId: unknown }>())?.userId)).toBe(A.technician.id);
  });
});
