/**
 * M03/B2: task repository and routes: visibility per role, assignment rules, delegation (+ notification),
 * comments (15-minute edit window with fake timers, soft delete), status/completedAt, supervision counts with
 * Europe/Luxembourg day boundaries, project summary counter, workflow guard, index usage.
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import AuditLog from "@/db/models/AuditLog";
import Notification from "@/db/models/Notification";
import Task from "@/db/models/Task";
import {
  addTaskComment,
  createTask,
  delegateTask,
  getTaskSupervision,
  listTasks,
  setTaskStatus,
  type TaskAccess,
} from "@/db/repository/task";
import { GET as summaryRoute } from "@/app/api/projects/[id]/summary/route";
import { GET as supervisionRoute } from "@/app/api/tasks/supervision/route";
import { POST as createRoute } from "@/app/api/tasks/route";
import { DELETE as deleteCommentRoute, PATCH as editCommentRoute } from "@/app/api/tasks/[id]/comments/[commentId]/route";
import { POST as transitionRoute } from "@/app/api/workflows/transition/route";
import { makeClient, makeProject, makeTask, makeUser, makeWorkflowDefinition } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { taskListQuerySchema, type CreateTaskInput } from "@/validators/task.schema";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let secretary: SessionUser;
let standard: SessionUser;
let readOnly: SessionUser;
let clientA: mongoose.Types.ObjectId;

const accessOf = (user: SessionUser, canManage = false): TaskAccess => ({ userId: user.id, role: user.role, canManage });
const adminAccess = (t: Tenant) => accessOf(t.admin, true);

async function addUser(tenant: Tenant, role: string, locale: "en" | "fr" = "fr"): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager", locale });
  tenant.scope.companyUserIds.push(user._id as mongoose.Types.ObjectId);
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function create(t: Tenant, access: TaskAccess, input: Partial<CreateTaskInput> = {}) {
  return createTask({ companyId: t.companyId, scope: t.scope, access, input: { title: "Task", ...input } as CreateTaskInput, customFields: {} });
}

async function created(t: Tenant, access: TaskAccess, input: Partial<CreateTaskInput> = {}) {
  const result = await create(t, access, input);
  if (!result.success) throw new Error(result.message);
  return result.data;
}

const list = (t: Tenant, access: TaskAccess, query: Record<string, unknown> = {}, now?: Date) =>
  listTasks({ companyId: t.companyId, access, query: taskListQuerySchema.parse(query), now });

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await Task.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  manager = await addUser(A, "manager");
  secretary = await addUser(A, "secretary");
  standard = await addUser(A, "standard_user", "en");
  readOnly = await addUser(A, "read_only");
  clientA = (await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id as mongoose.Types.ObjectId;
  session.user = A.admin;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("create & assignment rules", () => {
  it("creates a todo task with creator, initial workflow step, assignee notification (bell + Notification) and audit", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "task",
      steps: [
        { key: "new", label: { en: "New", fr: "Nouveau" }, order: 0, isInitial: true },
        { key: "checked", label: { en: "Checked", fr: "Vérifié" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "new", to: "checked" }],
    });
    const task = await created(A, adminAccess(A), { assigneeId: standard.id, priority: "high" });
    expect(task).toMatchObject({ status: "todo", priority: "high", workflowStep: "new", assignee: { _id: standard.id }, creator: { _id: A.admin.id } });
    const notification = await Notification.findOne({ userId: standard.id, type: "task_assigned" }).lean();
    expect(notification?.title).toBe("Task assigned to you: Task");
    expect(await ActivityLog.countDocuments({ user: standard.id, action: "task_assigned", entityType: "task" })).toBe(1);
    expect(await AuditLog.countDocuments({ entityType: "task", entityId: String(task._id), action: "created" })).toBe(1);
  });

  it("technician / standard user without tasks:manage: self or unassigned ok, someone else → 403", async () => {
    expect((await create(A, accessOf(A.technician), { assigneeId: A.technician.id })).success).toBe(true);
    expect((await create(A, accessOf(A.technician))).success).toBe(true);
    expect(await create(A, accessOf(A.technician), { assigneeId: standard.id })).toMatchObject({ status: 403, message: "__i18n__:tasks.assignNotAllowed" });
    expect(await create(A, accessOf(standard), { assigneeId: A.technician.id })).toMatchObject({ status: 403 });
    // A secretary may assign others; a technician granted tasks:manage too.
    expect((await create(A, accessOf(secretary), { assigneeId: A.technician.id })).success).toBe(true);
    expect((await create(A, accessOf(A.technician, true), { assigneeId: standard.id })).success).toBe(true);
  });

  it.each([
    ["assigneeId", () => ({ assigneeId: B.technician.id })],
    ["projectId", () => ({ projectId: "64b0000000000000000000ff" })],
    ["relatedId", () => ({ relatedType: "client" as const, relatedId: "64b0000000000000000000ff" })],
  ])("another company's / unknown %s → 400 tasks.invalidReference", async (field, input) => {
    expect(await create(A, adminAccess(A), input())).toMatchObject({ success: false, status: 400, field, message: "__i18n__:tasks.invalidReference" });
    expect(await Task.countDocuments({})).toBe(0);
  });

  it("a project of another company or one the technician is not on → 400", async () => {
    const foreign = await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: (await makeClient({ userId: B.admin.id, companyId: B.companyId }))._id, number: "PRJ-B" });
    const notMine = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA, number: "PRJ-1" });
    const mine = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA, number: "PRJ-2", teamUserIds: [A.technician.id] });
    expect(await create(A, adminAccess(A), { projectId: String(foreign._id) })).toMatchObject({ status: 400, field: "projectId" });
    expect(await create(A, accessOf(A.technician), { projectId: String(notMine._id) })).toMatchObject({ status: 400, field: "projectId" });
    expect(await create(A, accessOf(A.technician), { projectId: String(mine._id) })).toMatchObject({ success: true });
  });

  it("route: companyId / createdBy / status / comments in the body are ignored", async () => {
    session.user = A.admin;
    const response = await createRoute(
      request("/api/tasks", "POST", { title: "Forged", companyId: String(B.companyId), createdBy: B.admin.id, status: "done", comments: [{ body: "x" }] })
    );
    expect(response.status).toBe(201);
    const row = await Task.findOne({ title: "Forged" }).lean();
    expect(String(row?.companyId)).toBe(String(A.companyId));
    expect(String(row?.createdBy)).toBe(A.admin.id);
    expect(row?.status).toBe("todo");
    expect(row?.comments).toEqual([]);
  });
});

describe("visibility", () => {
  it("technician / secretary see assigned, created or project-team tasks; manager and read_only see all", async () => {
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA, number: "PRJ-1", teamUserIds: [A.technician.id] });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id, title: "assigned" });
    await makeTask({ companyId: A.companyId, createdBy: A.technician.id, title: "own" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: manager.id, projectId: project._id, title: "team" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: manager.id, title: "other" });
    await makeTask({ companyId: B.companyId, createdBy: B.admin.id, assigneeId: B.technician.id, title: "beta" });

    const titles = async (access: TaskAccess) => (await list(A, access, { sortBy: "title" })).items.map((item) => item.title);
    expect(await titles(accessOf(A.technician))).toEqual(["assigned", "own", "team"]);
    expect(await titles(accessOf(secretary))).toEqual([]);
    expect(await titles(accessOf(manager))).toEqual(["assigned", "other", "own", "team"]);
    expect(await titles(accessOf(readOnly))).toEqual(["assigned", "other", "own", "team"]);
    expect(await titles(accessOf(secretary, true))).toEqual(["assigned", "other", "own", "team"]);
  });

  it("filters: assigneeId=me, overdue=true (Luxembourg day), status/priority lists, search", async () => {
    const now = new Date("2026-12-01T23:30:00.000Z"); // 2 December 00:30 in Luxembourg
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id, title: "due 1 Dec", dueDate: new Date("2026-12-01T12:00:00.000Z") });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id, title: "due 2 Dec", dueDate: new Date("2026-12-02T10:00:00.000Z"), priority: "urgent" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id, title: "done late", dueDate: new Date("2026-11-20T10:00:00.000Z"), status: "done" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: manager.id, title: "manager late", dueDate: new Date("2026-11-20T10:00:00.000Z") });

    const me = await list(A, accessOf(A.technician), { assigneeId: "me", overdue: "true" }, now);
    expect(me.items.map((item) => [item.title, item.overdue])).toEqual([["due 1 Dec", true]]);
    expect((await list(A, adminAccess(A), { overdue: "true" }, now)).items.map((item) => item.title)).toEqual(["manager late", "due 1 Dec"]);
    expect((await list(A, adminAccess(A), { priority: ["urgent"] }, now)).items.map((item) => item.title)).toEqual(["due 2 Dec"]);
    expect((await list(A, adminAccess(A), { status: ["done"] }, now)).items.map((item) => item.title)).toEqual(["done late"]);
    expect((await list(A, adminAccess(A), { search: "MANAGER" }, now)).items.map((item) => item.title)).toEqual(["manager late"]);
  });

  it("hot list queries use the companyId indexes (no COLLSCAN)", async () => {
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id });
    await expectIndexUsed(Task, { companyId: A.companyId, deletedAt: null, assigneeId: new mongoose.Types.ObjectId(A.technician.id), status: { $in: ["todo"] } }, { dueDate: 1, _id: 1 });
    await expectIndexUsed(Task, { companyId: A.companyId, deletedAt: null, dueDate: { $lt: new Date() }, status: { $in: ["todo"] } }, { dueDate: 1 });
    await expectIndexUsed(Task, { companyId: A.companyId, projectId: new mongoose.Types.ObjectId(), deletedAt: null, status: { $in: ["todo"] } });
  });
});

describe("status", () => {
  it("done sets completedAt, reopening clears it; same status → 409", async () => {
    const task = await created(A, adminAccess(A));
    const done = await setTaskStatus({ companyId: A.companyId, scope: A.scope, access: adminAccess(A), id: String(task._id), to: "done" });
    expect(done.success && done.data.completedAt).toBeInstanceOf(Date);
    const reopened = await setTaskStatus({ companyId: A.companyId, scope: A.scope, access: adminAccess(A), id: String(task._id), to: "in_progress" });
    expect(reopened.success && reopened.data.completedAt).toBeNull();
    expect(await setTaskStatus({ companyId: A.companyId, scope: A.scope, access: adminAccess(A), id: String(task._id), to: "in_progress" })).toMatchObject({ status: 409 });
    expect(await AuditLog.countDocuments({ entityId: String(task._id), action: "status_changed" })).toBe(2);
  });

  it("another company's task → 404", async () => {
    const foreign = await makeTask({ companyId: B.companyId, createdBy: B.admin.id });
    expect(await setTaskStatus({ companyId: A.companyId, scope: A.scope, access: adminAccess(A), id: String(foreign._id), to: "done" })).toMatchObject({ status: 404 });
  });
});

describe("delegation", () => {
  it("the assignee delegates: entry pushed, new assignee notified (task_delegated, bell), audit", async () => {
    const task = await makeTask({ companyId: A.companyId, createdBy: manager.id, assigneeId: A.technician.id, title: "Fix door" });
    const result = await delegateTask({ companyId: A.companyId, scope: A.scope, access: accessOf(A.technician), id: String(task._id), toUserId: standard.id, note: "Busy" });
    expect(result.success).toBe(true);
    const row = await Task.findOne({ _id: task._id }).lean();
    expect(String(row?.assigneeId)).toBe(standard.id);
    expect(row?.delegation).toHaveLength(1);
    expect(row?.delegation[0]).toMatchObject({ note: "Busy" });
    expect(String(row?.delegation[0].fromUserId)).toBe(A.technician.id);
    expect(String(row?.delegation[0].toUserId)).toBe(standard.id);
    const notification = await Notification.findOne({ userId: standard.id, type: "task_delegated" }).lean();
    expect(notification?.title).toBe("Task delegated to you: Fix door"); // standard user's locale is en
    expect(await ActivityLog.countDocuments({ user: standard.id, action: "task_delegated" })).toBe(1);
    expect(await AuditLog.countDocuments({ entityId: String(task._id), action: "delegated" })).toBe(1);
  });

  it("only the assignee or tasks:manage may delegate; same user → 400; foreign user → 400", async () => {
    const task = await makeTask({ companyId: A.companyId, createdBy: A.technician.id, assigneeId: manager.id });
    const delegate = (access: TaskAccess, toUserId: string) => delegateTask({ companyId: A.companyId, scope: A.scope, access, id: String(task._id), toUserId });
    expect(await delegate(accessOf(A.technician), standard.id)).toMatchObject({ status: 403, message: "__i18n__:tasks.delegateNotAllowed" });
    expect(await delegate(adminAccess(A), manager.id)).toMatchObject({ status: 400, field: "toUserId" });
    expect(await delegate(adminAccess(A), B.technician.id)).toMatchObject({ status: 400, field: "toUserId", message: "__i18n__:tasks.invalidReference" });
    expect(await delegate(adminAccess(A), standard.id)).toMatchObject({ success: true });
  });
});

describe("comments", () => {
  it("notifies the assignee and the creator, never the author", async () => {
    const task = await makeTask({ companyId: A.companyId, createdBy: manager.id, assigneeId: A.technician.id, title: "Paint" });
    await addTaskComment({ companyId: A.companyId, scope: A.scope, access: accessOf(A.technician), id: String(task._id), body: "Started" });
    expect((await Notification.find({ type: "task_comment" }).lean()).map((row) => String(row.userId))).toEqual([manager.id]);
    await addTaskComment({ companyId: A.companyId, scope: A.scope, access: adminAccess(A), id: String(task._id), body: "Thanks" });
    expect((await Notification.find({ type: "task_comment" }).lean()).map((row) => String(row.userId)).sort()).toEqual([manager.id, manager.id, A.technician.id].sort());
  });

  it("author edits within 15 minutes (fake timers), then 409; others 403; delete → [deleted] by author or manager", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
    const task = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id });
    const added = await addTaskComment({ companyId: A.companyId, scope: A.scope, access: accessOf(A.technician), id: String(task._id), body: "First" });
    if (!added.success) throw new Error(added.message);
    const commentId = String(added.data.comments?.[0]._id);
    const url = `/api/tasks/${task._id}/comments/${commentId}`;
    const ids = { params: Promise.resolve({ id: String(task._id), commentId }) };

    vi.setSystemTime(new Date("2026-12-01T09:14:00.000Z"));
    session.user = A.technician;
    expect((await editCommentRoute(request(url, "PATCH", { body: "Edited" }), ids)).status).toBe(200);
    session.user = A.admin;
    expect((await editCommentRoute(request(url, "PATCH", { body: "Hijack" }), { params: Promise.resolve({ id: String(task._id), commentId }) })).status).toBe(403);

    vi.setSystemTime(new Date("2026-12-01T09:16:00.000Z"));
    session.user = A.technician;
    const late = await editCommentRoute(request(url, "PATCH", { body: "Too late" }), { params: Promise.resolve({ id: String(task._id), commentId }) });
    expect(late.status).toBe(409);
    expect((await late.json()).message).toBe("__i18n__:tasks.commentEditExpired");

    session.user = standard;
    expect((await deleteCommentRoute(request(url, "DELETE"), { params: Promise.resolve({ id: String(task._id), commentId }) })).status).toBe(404); // not visible to them
    session.user = A.technician;
    expect((await deleteCommentRoute(request(url, "DELETE"), { params: Promise.resolve({ id: String(task._id), commentId }) })).status).toBe(200);
    const row = await Task.findOne({ _id: task._id }).lean();
    expect(row?.comments[0]).toMatchObject({ body: "[deleted]" });
    expect(row?.comments[0].editedAt).toEqual(new Date("2026-12-01T09:14:00.000Z"));
    expect(row?.comments[0].deletedAt).toBeInstanceOf(Date);
  });

  it("a manager (tasks:manage) may delete another user's comment", async () => {
    const task = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id, comments: [{ authorId: A.technician.id, body: "x" }] });
    const commentId = String((await Task.findOne({ _id: task._id }).lean())?.comments[0]._id);
    session.user = manager;
    const response = await deleteCommentRoute(request(`/api/tasks/${task._id}/comments/${commentId}`, "DELETE"), { params: Promise.resolve({ id: String(task._id), commentId }) });
    expect(response.status).toBe(200);
  });
});

describe("supervision", () => {
  it("per-user counts with Europe/Luxembourg day boundaries + top overdue list, company only", async () => {
    const now = new Date("2026-12-01T23:30:00.000Z"); // Luxembourg: 2 December 00:30
    const t = (assigneeId: string, extra: Partial<Parameters<typeof makeTask>[0]>) =>
      makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId, ...extra });
    await t(A.technician.id, { title: "late (UTC today)", dueDate: new Date("2026-12-01T12:00:00.000Z") });
    await t(A.technician.id, { title: "today", dueDate: new Date("2026-12-02T10:00:00.000Z"), status: "in_progress" });
    await t(A.technician.id, { title: "tomorrow (Lux)", dueDate: new Date("2026-12-02T23:30:00.000Z"), status: "blocked" });
    await t(A.technician.id, { title: "done in period", status: "done", completedAt: new Date("2026-11-30T10:00:00.000Z") });
    await t(A.technician.id, { title: "done long ago", status: "done", completedAt: new Date("2026-10-01T10:00:00.000Z") });
    await t(manager.id, { title: "very late", dueDate: new Date("2026-11-01T10:00:00.000Z") });
    await t(manager.id, { title: "cancelled late", dueDate: new Date("2026-11-01T10:00:00.000Z"), status: "cancelled" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, title: "unassigned" });
    await makeTask({ companyId: B.companyId, createdBy: B.admin.id, assigneeId: B.technician.id, dueDate: new Date("2026-11-01T10:00:00.000Z") });

    const result = await getTaskSupervision({ companyId: A.companyId, from: new Date("2026-11-25T00:00:00.000Z"), to: now, now });
    const byUser = Object.fromEntries(result.users.map((row) => [row.userId, { open: row.open, inProgress: row.inProgress, blocked: row.blocked, overdue: row.overdue, dueToday: row.dueToday, doneInPeriod: row.doneInPeriod }]));
    expect(byUser[A.technician.id]).toEqual({ open: 3, inProgress: 1, blocked: 1, overdue: 1, dueToday: 1, doneInPeriod: 1 });
    expect(byUser[manager.id]).toEqual({ open: 1, inProgress: 0, blocked: 0, overdue: 1, dueToday: 0, doneInPeriod: 0 });
    expect(Object.keys(byUser)).toHaveLength(2);
    expect(result.unassignedOpen).toBe(1);
    expect(result.overdue.map((task) => task.title)).toEqual(["very late", "late (UTC today)"]);
    expect(result.today).toEqual({ start: "2026-12-01T23:00:00.000Z", end: "2026-12-02T23:00:00.000Z" });
  });

  it("route: tasks:manage only (standard user 403, manager 200)", async () => {
    session.user = standard;
    expect((await supervisionRoute(request("/api/tasks/supervision"))).status).toBe(403);
    session.user = manager;
    const response = await supervisionRoute(request("/api/tasks/supervision?from=2026-11-01&to=2026-11-30"));
    expect(response.status).toBe(200);
    expect((await response.json()).item.period).toEqual({ from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" });
    expect((await supervisionRoute(request("/api/tasks/supervision?from=2026-12-01&to=2026-11-01"))).status).toBe(400);
  });
});

describe("integration with projects and workflows", () => {
  it("project summary counts the project's open tasks", async () => {
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA, number: "PRJ-1" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, projectId: project._id });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, projectId: project._id, status: "blocked" });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, projectId: project._id, status: "done" });
    const response = await summaryRoute(request(`/api/projects/${project._id}/summary`), params(String(project._id)));
    expect((await response.json()).item.counts.openTasks).toBe(2);
  });

  it("workflow transition on a task the technician cannot see → 404; on their own task → 200", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "task",
      steps: [
        { key: "new", label: { en: "New", fr: "Nouveau" }, order: 0, isInitial: true },
        { key: "checked", label: { en: "Checked", fr: "Vérifié" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "new", to: "checked" }],
    });
    const hidden = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: manager.id });
    const mine = await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.technician.id });
    session.user = A.technician;
    expect((await transitionRoute(request("/api/workflows/transition", "POST", { entity: "task", recordId: String(hidden._id), to: "checked" }))).status).toBe(404);
    const response = await transitionRoute(request("/api/workflows/transition", "POST", { entity: "task", recordId: String(mine._id), to: "checked" }));
    expect(response.status).toBe(200);
    expect((await Task.findOne({ _id: mine._id }).lean())?.workflowStep).toBe("checked");
  });
});
