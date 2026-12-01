/**
 * M03/B6: time entries through the route handlers: quarter-hour validation, future dates, the 24 h day limit
 * (sequential + concurrent), the 7-day edit window (fake Date), own vs projects:manage, project visibility,
 * cost snapshot + stripping without projectFinancials, audit, another company (404).
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import TimeEntry from "@/db/models/TimeEntry";
import { GET as listRoute, POST as createRoute } from "@/app/api/time-entries/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/time-entries/[id]/route";
import { createI18nKey } from "@/lib/i18n/messages";
import { businessDay } from "@/lib/time-entries/rules";
import { makeClient, makeProject, makeTask, makeTimeEntry, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "./custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let standard: SessionUser;
let outsider: SessionUser;
const ctx: Record<string, string> = {};
const DAY = 24 * 60 * 60 * 1000;

async function addUser(tenant: Tenant, role: string, hourlyCostRate: number | null = null): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager", hourlyCostRate });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown>; items?: Array<Record<string, unknown>>; totals?: Record<string, unknown> };
}

const create = (body: Record<string, unknown>) => createRoute(request("http://localhost/api/time-entries", "POST", body));
const patch = (id: string, body: Record<string, unknown>) => patchRoute(request(`http://localhost/api/time-entries/${id}`, "PATCH", body), params(id));
const list = (query = "") => listRoute(request(`http://localhost/api/time-entries${query}`));

beforeAll(startMongo);
afterAll(stopMongo);
afterEach(() => vi.useRealTimers());

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Time");
  B = await seedTenant("Beta Time");
  manager = await addUser(A, "manager", 60);
  standard = await addUser(A, "standard_user", 40);
  outsider = await addUser(A, "standard_user", 35);
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Time Client" });
  const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-T-1", teamUserIds: [standard.id] });
  const other = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-T-2" });
  const task = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, projectId: project._id, title: "Tiling" });
  const otherTask = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, projectId: other._id, title: "Other" });
  const betaClient = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Client" });
  const betaProject = await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: betaClient._id, number: "PRJ-B-1" });
  Object.assign(ctx, { project: String(project._id), other: String(other._id), task: String(task._id), otherTask: String(otherTask._id), betaProject: String(betaProject._id) });
  session.user = standard;
});

describe("create", () => {
  it("creates an own entry with the cost snapshot, audited; money stripped without projectFinancials", async () => {
    const response = await create({ projectId: ctx.project, taskId: ctx.task, date: businessDay(new Date()), hours: 7.5, note: "Tiling", costRateSnapshot: 1, createdBy: manager.id });
    expect(response.status).toBe(201);
    const item = (await json(response)).item!;
    expect(item).toMatchObject({ userId: standard.id, hours: 7.5, note: "Tiling", billable: true, project: { number: "PRJ-T-1" }, task: { title: "Tiling" }, editable: true });
    expect(item).not.toHaveProperty("costRateSnapshot");
    expect(item).not.toHaveProperty("cost");
    const stored = await TimeEntry.findOne({ _id: item._id }).lean();
    expect(stored).toMatchObject({ costRateSnapshot: 40, createdBy: new mongoose.Types.ObjectId(standard.id) });
    expect(await AuditLog.countDocuments({ entityType: "timeEntry", action: "created", companyId: A.companyId })).toBe(1);

    session.user = manager;
    const managerList = await json(await list(`?projectId=${ctx.project}`));
    expect(managerList.items![0]).toMatchObject({ costRateSnapshot: 40, cost: 300 });
  });

  it("validates quarter hours, the 0.25–24 range and the date (not after tomorrow, Luxembourg)", async () => {
    for (const hours of [0.1, 1.3, 0, 24.5]) {
      const response = await create({ projectId: ctx.project, date: businessDay(new Date()), hours });
      expect(response.status).toBe(400);
      expect((await json(response)).errors).toEqual(expect.arrayContaining([expect.objectContaining({ field: "hours" })]));
    }
    expect((await create({ projectId: ctx.project, date: businessDay(new Date(), 1), hours: 1 })).status).toBe(201);
    const future = await create({ projectId: ctx.project, date: businessDay(new Date(), 2), hours: 1 });
    expect(future.status).toBe(400);
    expect((await json(future)).message).toBe(createI18nKey("time.futureDate"));
  });

  it("refuses more than 24 h per user per day (409 time.dayLimit), also under concurrency", async () => {
    const day = businessDay(new Date(), -1);
    expect((await create({ projectId: ctx.project, date: day, hours: 16 })).status).toBe(201);
    expect((await create({ projectId: ctx.project, date: day, hours: 8 })).status).toBe(201);
    const over = await create({ projectId: ctx.project, date: day, hours: 0.25 });
    expect(over.status).toBe(409);
    expect((await json(over)).message).toBe(createI18nKey("time.dayLimit"));

    const other = businessDay(new Date(), -2);
    const results = await Promise.all(Array.from({ length: 5 }, () => create({ projectId: ctx.project, date: other, hours: 10 })));
    const statuses = results.map((response) => response.status);
    expect(statuses.filter((status) => status === 201).length).toBeLessThanOrEqual(2);
    expect(statuses.every((status) => status === 201 || status === 409)).toBe(true);
    const [sum] = await TimeEntry.aggregate([{ $match: { companyId: A.companyId, userId: new mongoose.Types.ObjectId(standard.id), date: new Date(`${other}T00:00:00.000Z`), deletedAt: null } }, { $group: { _id: null, hours: { $sum: "$hours" } } }]);
    expect(sum?.hours ?? 0).toBeLessThanOrEqual(24);
  });

  it("needs projects:manage to record hours for someone else; the worker must be an active company user", async () => {
    const day = businessDay(new Date());
    const denied = await create({ projectId: ctx.project, userId: manager.id, date: day, hours: 1 });
    expect(denied.status).toBe(403);
    session.user = manager;
    const forOther = await create({ projectId: ctx.project, userId: standard.id, date: day, hours: 2 });
    expect(forOther.status).toBe(201);
    expect((await json(forOther)).item).toMatchObject({ userId: standard.id, createdBy: manager.id, costRateSnapshot: 40, cost: 80 });
    const foreignUser = await create({ projectId: ctx.project, userId: B.admin.id, date: day, hours: 1 });
    expect(foreignUser.status).toBe(400);
    expect((await json(foreignUser)).errors).toEqual([expect.objectContaining({ field: "userId" })]);
  });

  it("checks the project visibility, the task's project and the company (404 / 400)", async () => {
    const day = businessDay(new Date());
    expect((await create({ projectId: ctx.other, date: day, hours: 1 })).status).toBe(404);
    expect((await create({ projectId: ctx.betaProject, date: day, hours: 1 })).status).toBe(404);
    const wrongTask = await create({ projectId: ctx.project, taskId: ctx.otherTask, date: day, hours: 1 });
    expect(wrongTask.status).toBe(400);
    expect((await json(wrongTask)).errors).toEqual([expect.objectContaining({ field: "taskId" })]);
  });

  it("refuses roles without projects:edit (technician: projects:view)", async () => {
    session.user = A.technician;
    expect((await create({ projectId: ctx.project, date: businessDay(new Date()), hours: 1 })).status).toBe(403);
  });
});

describe("list", () => {
  it("lists own entries only without projects:manage; managers see everyone with per-user totals", async () => {
    const day = businessDay(new Date(), -1);
    await makeTimeEntry({ companyId: A.companyId, projectId: ctx.project, userId: standard.id, date: day, hours: 3, costRateSnapshot: 40 });
    await makeTimeEntry({ companyId: A.companyId, projectId: ctx.project, userId: manager.id, date: day, hours: 5, costRateSnapshot: 60 });
    await makeTimeEntry({ companyId: B.companyId, projectId: ctx.betaProject, userId: B.admin.id, date: day, hours: 9 });

    const own = await json(await list());
    expect(own.items!.map((row) => row.userId)).toEqual([standard.id]);
    expect(own.totals).toMatchObject({ hours: 3 });
    expect((await list(`?userId=${manager.id}`)).status).toBe(403);

    session.user = manager;
    const all = await json(await list(`?projectId=${ctx.project}`));
    expect(all.items).toHaveLength(2);
    expect(all.totals).toMatchObject({ hours: 8 });
    expect((all.totals!.byUser as Array<{ userId: string }>).map((row) => row.userId).sort()).toEqual([manager.id, standard.id].sort());
    const filtered = await json(await list(`?userId=${standard.id}&from=${day}&to=${day}`));
    expect(filtered.items).toHaveLength(1);
    expect((await list(`?projectId=${ctx.betaProject}`)).status).toBe(404);
  });
});

describe("edit window + rights", () => {
  it("lets the worker change their entry for 7 days, then 403; projects:manage any time", async () => {
    const createdAt = new Date("2026-12-01T10:00:00.000Z");
    const entry = await makeTimeEntry({ companyId: A.companyId, projectId: ctx.project, userId: standard.id, date: "2026-11-30", hours: 2, createdAt });
    const id = String(entry._id);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(createdAt.getTime() + 6 * DAY));
    const ok = await patch(id, { hours: 2.5, note: "Updated" });
    expect(ok.status).toBe(200);
    expect((await json(ok)).item).toMatchObject({ hours: 2.5, note: "Updated" });
    expect(await AuditLog.countDocuments({ entityType: "timeEntry", action: "updated", entityId: id })).toBe(2);

    vi.setSystemTime(new Date(createdAt.getTime() + 8 * DAY));
    const late = await patch(id, { hours: 3 });
    expect(late.status).toBe(403);
    expect((await json(late)).message).toBe(createI18nKey("time.editWindowClosed"));
    expect((await deleteRoute(request(`http://localhost/api/time-entries/${id}`, "DELETE"), params(id))).status).toBe(403);

    session.user = manager;
    expect((await patch(id, { hours: 3 })).status).toBe(200);
    expect((await deleteRoute(request(`http://localhost/api/time-entries/${id}`, "DELETE"), params(id))).status).toBe(200);
    expect(await TimeEntry.findOne({ _id: id }).lean()).toMatchObject({ deletedAt: expect.any(Date) });
    expect(await AuditLog.countDocuments({ entityType: "timeEntry", action: "deleted", entityId: id })).toBe(1);
  });

  it("hides other people's entries (404) and applies the day limit on update", async () => {
    const day = businessDay(new Date(), -1);
    const mine = await makeTimeEntry({ companyId: A.companyId, projectId: ctx.project, userId: standard.id, date: day, hours: 20, createdAt: new Date() });
    await makeTimeEntry({ companyId: A.companyId, projectId: ctx.project, userId: standard.id, date: businessDay(new Date(), -2), hours: 10, createdAt: new Date() });
    const theirs = await makeTimeEntry({ companyId: A.companyId, projectId: ctx.project, userId: outsider.id, date: day, hours: 1, createdAt: new Date() });
    expect((await patch(String(theirs._id), { hours: 2 })).status).toBe(404);
    const moved = await patch(String(mine._id), { date: businessDay(new Date(), -2) });
    expect(moved.status).toBe(409);
    expect((await patch(String(mine._id), { hours: 24 })).status).toBe(200);
  });

  it("answers 404 for another company's entry and an unknown id", async () => {
    const beta = await makeTimeEntry({ companyId: B.companyId, projectId: ctx.betaProject, userId: B.admin.id, date: "2026-11-30", hours: 1 });
    session.user = A.admin;
    expect((await patch(String(beta._id), { hours: 2 })).status).toBe(404);
    expect((await deleteRoute(request("http://localhost/api/time-entries/x", "DELETE"), params("64b0000000000000000000ff"))).status).toBe(404);
    expect(await TimeEntry.findOne({ _id: beta._id }).lean()).toMatchObject({ hours: 1, deletedAt: null });
  });
});

describe("index usage", () => {
  it("lists by project and by user with the companyId indexes", async () => {
    const { expectIndexUsed } = await import("@/tests/setup/index-usage");
    await expectIndexUsed(TimeEntry, { companyId: A.companyId, projectId: new mongoose.Types.ObjectId(ctx.project), deletedAt: null }, { date: -1 });
    await expectIndexUsed(TimeEntry, { companyId: A.companyId, userId: new mongoose.Types.ObjectId(standard.id), deletedAt: null }, { date: -1 });
  });
});
