/**
 * M05/B5 (T2): site reminders end to end on the in-memory DB (route handlers with a mocked session).
 * Scheduling: assignment create / time change / shorter dates / delete, absence approved then cancelled, rule changes
 * (company + project override + inherit), idempotency. Dispatcher: push (bell + Notification + Web Push) and email in
 * the recipient's language, two concurrent runs deliver each row once, retries (+5 min) then failed, Redis lock,
 * stale "sending" recovery, dispatch-time re-validation (project on hold, opt-out, SMS gating), checklist reminders
 * computed at dispatch time (once, not when completed), 500 rows < 30 s, cron route auth + asOf, index usage.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import PushSubscription from "@/db/models/PushSubscription";
import ReminderRule from "@/db/models/ReminderRule";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import User from "@/db/models/User";
import { scheduleForAssignment } from "@/lib/reminders/schedule-construction";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { clearPushOutbox, getPushOutbox } from "@/lib/testing/push-outbox";
import { makeAbsence, makeAssignment, makeClient, makeProject, makeProjectChecklist, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const emailControl = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock("@/lib/email", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/email")>();
  return {
    ...original,
    sendConstructionReminder: async (input: Parameters<typeof original.sendConstructionReminder>[0]) => {
      emailControl.calls += 1;
      if (emailControl.fail) throw new Error("smtp down");
      return original.sendConstructionReminder(input);
    },
  };
});

const lockControl = vi.hoisted(() => ({ acquire: true, released: 0 }));
vi.mock("@/lib/cron/redis-lock", () => ({
  acquireLock: async () => lockControl.acquire,
  releaseLock: async () => {
    lockControl.released += 1;
  },
}));

import { POST as createAssignmentRoute } from "@/app/api/projects/[id]/assignments/route";
import { DELETE as deleteAssignmentRoute, PATCH as patchAssignmentRoute } from "@/app/api/projects/[id]/assignments/[assignmentId]/route";
import { POST as approveAbsence } from "@/app/api/absences/[id]/approve/route";
import { POST as cancelAbsence } from "@/app/api/absences/[id]/cancel/route";
import { GET as getRules, PUT as putRules } from "@/app/api/reminder-rules/route";
import { GET as getProjectRules, PUT as putProjectRules } from "@/app/api/projects/[id]/reminder-rules/route";
import { GET as cronGet } from "@/app/api/cron/construction-reminders/route";
import { runConstructionReminders } from "@/lib/reminders/dispatcher";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let worker: SessionUser;
let supervisor: SessionUser;
let projectA: string;
let projectB: string;

const T0 = new Date("2026-12-01T08:00:00.000Z");
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const assignmentParams = (id: string, assignmentId: string) => ({ params: Promise.resolve({ id, assignmentId }) });

async function sessionFor(tenant: Tenant, role: string, locale: "en" | "fr" = "en"): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never, locale });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function assign(body: Record<string, unknown>, projectId = projectA): Promise<string> {
  session.user = manager;
  const response = await createAssignmentRoute(request(`/api/projects/${projectId}/assignments`, "POST", body), idParams(projectId));
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json()).item._id;
}

const rowsOf = (assignmentId: string, status?: string) =>
  ScheduledNotification.find({ sourceType: "assignment", sourceId: new mongoose.Types.ObjectId(assignmentId), ...(status ? { status } : {}) })
    .sort({ dedupeKey: 1 })
    .lean<Array<Record<string, unknown> & { dedupeKey: string; status: string; sendAt: Date }>>();

const run = (now: Date, options: { limit?: number } = {}) => runConstructionReminders({ now, ...options });

async function subscribe(userId: string, companyId: mongoose.Types.ObjectId) {
  await PushSubscription.create({ companyId, userId, endpoint: `https://fcm.googleapis.com/fcm/send/${userId}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  await clearDb();
  clearOutbox();
  clearPushOutbox();
  emailControl.fail = false;
  emailControl.calls = 0;
  lockControl.acquire = true;
  lockControl.released = 0;
  A = await seedTenant("Alpha Reminders");
  B = await seedTenant("Beta Reminders");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  manager = await sessionFor(A, "manager");
  worker = await sessionFor(A, "technician", "fr");
  supervisor = await sessionFor(A, "technician", "en");
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Rue Alpha", status: "in_progress", supervisorId: supervisor.id }))._id);
  projectB = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Rue Beta", status: "in_progress" }))._id);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.REDIS_HOST;
  delete process.env.REDIS_PASSWORD;
});

describe("scheduling", () => {
  it("an assignment schedules day × offset × channel start reminders in the person's language (default rules created lazily)", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-08", startTime: "07:30", departureTime: "06:45" });
    const rows = await rowsOf(id);
    expect(rows.map((row) => `${row.dedupeKey}@${row.sendAt.toISOString()}`)).toEqual([
      `assign:${id}:start:-120:email:2026-12-07@2026-12-07T04:30:00.000Z`,
      `assign:${id}:start:-120:email:2026-12-08@2026-12-08T04:30:00.000Z`,
      `assign:${id}:start:-120:push:2026-12-07@2026-12-07T04:30:00.000Z`,
      `assign:${id}:start:-120:push:2026-12-08@2026-12-08T04:30:00.000Z`,
      `assign:${id}:start:-60:email:2026-12-07@2026-12-07T05:30:00.000Z`,
      `assign:${id}:start:-60:email:2026-12-08@2026-12-08T05:30:00.000Z`,
      `assign:${id}:start:-60:push:2026-12-07@2026-12-07T05:30:00.000Z`,
      `assign:${id}:start:-60:push:2026-12-08@2026-12-08T05:30:00.000Z`,
    ]);
    expect(rows.every((row) => row.status === "pending" && String(row.userId) === worker.id && String(row.companyId) === String(A.companyId))).toBe(true);
    expect(rows[0].payload).toMatchObject({ title: "Début de chantier à 07:30 : PRJ-A-1", url: "/field" });
    expect((rows[0].payload as { body: string }).body).toContain("Rue Alpha");
    expect(await ReminderRule.countDocuments({ companyId: A.companyId, projectId: null })).toBe(3);
  });

  it("is idempotent: scheduling again changes nothing", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    const before = await rowsOf(id);
    await scheduleForAssignment(A.companyId, id);
    await scheduleForAssignment(A.companyId, id);
    const after = await rowsOf(id);
    expect(after.map((row) => [row.dedupeKey, row.status, row.sendAt.toISOString()])).toEqual(before.map((row) => [row.dedupeKey, row.status, row.sendAt.toISOString()]));
  });

  it("a time change moves the pending reminders; shorter dates cancel the removed day; deleting cancels everything", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-08", startTime: "07:30" });
    session.user = manager;
    const moved = await patchAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "PATCH", { startTime: "09:00", endDate: "2026-12-07" }), assignmentParams(projectA, id));
    expect(moved.status).toBe(200);
    const pending = await rowsOf(id, "pending");
    expect(pending.map((row) => row.day)).toEqual(["2026-12-07", "2026-12-07", "2026-12-07", "2026-12-07"]);
    expect(pending.find((row) => row.dedupeKey.includes(":-60:push:"))?.sendAt.toISOString()).toBe("2026-12-07T07:00:00.000Z");
    expect((await rowsOf(id, "cancelled")).map((row) => row.day)).toEqual(["2026-12-08", "2026-12-08", "2026-12-08", "2026-12-08"]);

    const deleted = await deleteAssignmentRoute(request(`/api/projects/${projectA}/assignments/${id}`, "DELETE"), assignmentParams(projectA, id));
    expect(deleted.status).toBe(200);
    expect(await rowsOf(id, "pending")).toEqual([]);
  });

  it("skips past reminders", async () => {
    vi.setSystemTime(new Date("2026-12-07T05:00:00.000Z"));
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    expect((await rowsOf(id)).map((row) => row.dedupeKey)).toEqual([`assign:${id}:start:-60:email:2026-12-07`, `assign:${id}:start:-60:push:2026-12-07`]);
  });

  it("an approved absence cancels the absent day; cancelling the absence brings it back", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-08", startTime: "07:30" });
    const absence = await makeAbsence({ companyId: A.companyId, userId: worker.id, createdBy: worker.id, startDate: "2026-12-08", endDate: "2026-12-08" });
    session.user = A.admin;
    const approved = await approveAbsence(request(`/api/absences/${absence._id}/approve`, "POST", { note: "ok" }), idParams(String(absence._id)));
    expect(approved.status).toBe(200);
    expect(new Set((await rowsOf(id, "pending")).map((row) => row.day))).toEqual(new Set(["2026-12-07"]));
    expect(new Set((await rowsOf(id, "cancelled")).map((row) => row.day))).toEqual(new Set(["2026-12-08"]));

    const cancelled = await cancelAbsence(request(`/api/absences/${absence._id}/cancel`, "POST", { note: "plans changed" }), idParams(String(absence._id)));
    expect(cancelled.status).toBe(200);
    expect(await AbsenceRequest.countDocuments({ _id: absence._id, status: "cancelled" })).toBe(1);
    expect((await rowsOf(id, "pending")).length).toBe(8);
  });

  it("a half-day absence keeps the reminders of that day", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    await makeAbsence({ companyId: A.companyId, userId: worker.id, createdBy: worker.id, status: "approved", startDate: "2026-12-07", endDate: "2026-12-07", halfDayStart: true });
    await scheduleForAssignment(A.companyId, id);
    expect((await rowsOf(id, "pending")).length).toBe(4);
  });
});

describe("reminder rules API", () => {
  const rule = (event: string, offsetsMinutes: number[], extra: Record<string, unknown> = {}) => ({ event, offsetsMinutes, channels: ["push"], recipients: "assignees", isActive: true, ...extra });

  it("GET returns the lazily created defaults; non-managers get 403", async () => {
    session.user = manager;
    const response = await getRules();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      smsEnabled: false,
      items: [
        { event: "assignment_start", offsetsMinutes: [120, 60], channels: ["push", "email"], recipients: "assignees", isActive: true, projectId: null },
        { event: "assignment_departure", offsetsMinutes: [60], channels: ["push"], recipients: "assignees", isActive: false, projectId: null },
        { event: "checklist_incomplete", offsetsMinutes: [60], channels: ["push"], recipients: "supervisor", isActive: true, projectId: null },
      ],
    });
    for (const role of ["technician", "standard_user", "secretary", "read_only"]) {
      session.user = await sessionFor(A, role);
      expect((await getRules()).status, role).toBe(403);
      expect((await putRules(request("/api/reminder-rules", "PUT", { rules: [rule("assignment_start", [30])] }))).status, role).toBe(403);
    }
  });

  it("PUT saves the company defaults and re-plans future assignments", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    session.user = manager;
    const response = await putRules(request("/api/reminder-rules", "PUT", { rules: [rule("assignment_start", [30, 30, 1440]), rule("assignment_departure", [15], { isActive: false })] }));
    expect(response.status).toBe(200);
    expect((await response.json()).items[0]).toMatchObject({ event: "assignment_start", offsetsMinutes: [1440, 30], channels: ["push"] });
    expect((await rowsOf(id, "pending")).map((row) => row.dedupeKey).sort()).toEqual([`assign:${id}:start:-1440:push:2026-12-07`, `assign:${id}:start:-30:push:2026-12-07`]);
    expect((await rowsOf(id, "cancelled")).length).toBe(4);
    const saved = await ReminderRule.findOne({ companyId: A.companyId, projectId: null, event: "assignment_start" }).lean<{ updatedBy: unknown }>();
    expect(String(saved?.updatedBy)).toBe(manager.id);
  });

  it.each([
    [{ rules: [] }, "rules"],
    [{ rules: [{ event: "assignment_start", offsetsMinutes: [2], channels: ["push"], recipients: "assignees", isActive: true }] }, "rules.0.offsetsMinutes.0"],
  ])("PUT 400 %j", async (body, field) => {
    session.user = manager;
    const response = await putRules(request("/api/reminder-rules", "PUT", body));
    expect(response.status).toBe(400);
    expect((await response.json()).errors.map((error: { field: string }) => error.field)).toContain(field);
  });

  it("project overrides apply to that project only; inherit removes them; another company's project → 404", async () => {
    const onA = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    const otherProject = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: (await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id, number: "PRJ-A-2", status: "planned" }))._id);
    const onOther = await assign({ userId: supervisor.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" }, otherProject);
    session.user = manager;
    const put = await putProjectRules(request(`/api/projects/${projectA}/reminder-rules`, "PUT", { rules: [rule("assignment_start", [45])] }), idParams(projectA));
    expect(put.status).toBe(200);
    const items = (await put.json()).items as Array<{ event: string; inherited: boolean; offsetsMinutes: number[] }>;
    expect(items.map((item) => [item.event, item.inherited])).toEqual([["assignment_start", false], ["assignment_departure", true], ["checklist_incomplete", true]]);
    expect((await rowsOf(onA, "pending")).map((row) => row.offsetMinutes)).toEqual([45]);
    expect((await rowsOf(onOther, "pending")).length).toBe(4);

    const inherit = await putProjectRules(request(`/api/projects/${projectA}/reminder-rules`, "PUT", { rules: [{ event: "assignment_start", inherit: true }] }), idParams(projectA));
    expect(inherit.status).toBe(200);
    expect((await (await getProjectRules(request(`/api/projects/${projectA}/reminder-rules`), idParams(projectA))).json()).items[0].inherited).toBe(true);
    expect((await rowsOf(onA, "pending")).length).toBe(4);

    expect((await getProjectRules(request(`/api/projects/${projectB}/reminder-rules`), idParams(projectB))).status).toBe(404);
    expect((await putProjectRules(request(`/api/projects/${projectB}/reminder-rules`, "PUT", { rules: [rule("assignment_start", [45])] }), idParams(projectB))).status).toBe(404);
    expect((await getProjectRules(request(`/api/projects/nope/reminder-rules`), idParams("nope"))).status).toBe(404);
    expect(await ReminderRule.countDocuments({ projectId: new mongoose.Types.ObjectId(projectB) })).toBe(0);
  });
});

describe("dispatcher", () => {
  const due = new Date("2026-12-07T04:30:10.000Z"); // the 120-minute reminders (04:30Z), 60-minute ones not yet

  it("delivers push (bell + Notification + Web Push) and email in the recipient's language, once", async () => {
    await subscribe(worker.id, A.companyId);
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    clearPushOutbox(); // the assignment_created push
    const totals = await run(due);
    expect(totals).toMatchObject({ ran: true, claimed: 2, sent: 2, failed: 0, retried: 0 });
    const push = getPushOutbox();
    expect(push).toHaveLength(1);
    expect(push[0]).toMatchObject({ userId: worker.id, urgency: "high" });
    expect(push[0].payload).toMatchObject({ title: "Début de chantier à 07:30 : PRJ-A-1", url: "/field" });
    expect(await Notification.countDocuments({ userId: worker.id, type: "assignment_reminder" })).toBe(1);
    expect(await ActivityLog.countDocuments({ user: new mongoose.Types.ObjectId(worker.id), action: "assignment_reminder" })).toBe(1);
    const emails = getOutbox().filter((message) => message.to.includes(worker.email));
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toBe("Rappel : Début de chantier à 07:30 : PRJ-A-1");
    expect((await rowsOf(id, "sent")).length).toBe(2);

    expect(await run(due)).toMatchObject({ claimed: 0, sent: 0 });
    expect(getPushOutbox()).toHaveLength(1);
  });

  it("two concurrent runs deliver every row exactly once", async () => {
    await subscribe(worker.id, A.companyId);
    const ids = await Promise.all(Array.from({ length: 6 }, async (_, index) => {
      const user = await makeUser({ companyId: A.companyId, role: "technician", locale: "en" });
      await subscribe(String(user._id), A.companyId);
      return assign({ userId: String(user._id), startDate: "2026-12-07", endDate: "2026-12-07", startTime: `07:${String(10 + index).padStart(2, "0")}` });
    }));
    clearPushOutbox(); // the assignment_created pushes
    const late = new Date("2026-12-07T06:30:00.000Z");
    const [first, second] = await Promise.all([run(late), run(late)]);
    expect(first.claimed + second.claimed).toBe(ids.length * 4);
    expect(first.sent + second.sent).toBe(ids.length * 4);
    expect(getPushOutbox()).toHaveLength(ids.length * 2);
    expect(getOutbox().length).toBe(ids.length * 2);
    expect(await ScheduledNotification.countDocuments({ status: "sent" })).toBe(ids.length * 4);
  });

  it("an email failure is retried in 5 minutes, then failed after the 3rd attempt", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    await ReminderRule.updateOne({ companyId: A.companyId, projectId: null, event: "assignment_start" }, { $set: { channels: ["email"], offsetsMinutes: [120] } });
    await scheduleForAssignment(A.companyId, id);
    const row = await ScheduledNotification.findOne({ dedupeKey: `assign:${id}:start:-120:email:2026-12-07` }).lean<{ _id: unknown }>();
    expect(row).toBeTruthy();
    await ScheduledNotification.deleteMany({ _id: { $ne: row!._id } });
    emailControl.fail = true;
    expect(await run(due)).toMatchObject({ claimed: 1, retried: 1 });
    let stored = await ScheduledNotification.findOne({ _id: row!._id }).lean<{ status: string; attempts: number; sendAt: Date; lastError: string }>();
    expect(stored).toMatchObject({ status: "pending", attempts: 1, lastError: "smtp down" });
    expect(stored!.sendAt.toISOString()).toBe("2026-12-07T04:35:10.000Z");
    expect(await run(due)).toMatchObject({ claimed: 0 });
    expect(await run(new Date("2026-12-07T04:35:10.000Z"))).toMatchObject({ claimed: 1, retried: 1 });
    expect(await run(new Date("2026-12-07T04:40:10.000Z"))).toMatchObject({ claimed: 1, failed: 1 });
    stored = await ScheduledNotification.findOne({ _id: row!._id }).lean();
    expect(stored).toMatchObject({ status: "failed", attempts: 3 });
    expect(emailControl.calls).toBe(3);
  });

  it("does not run while another run holds the Redis lock, and releases its own lock", async () => {
    process.env.REDIS_HOST = "127.0.0.1";
    process.env.REDIS_PASSWORD = "x";
    await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    lockControl.acquire = false;
    expect(await run(due)).toMatchObject({ ran: false, skippedLocked: true, claimed: 0 });
    expect(await ScheduledNotification.countDocuments({ status: "pending" })).toBe(4);
    lockControl.acquire = true;
    expect(await run(due)).toMatchObject({ ran: true, locked: true, claimed: 2 });
    expect(lockControl.released).toBe(1);
  });

  it("puts rows stuck in sending (> 10 min) back in the queue", async () => {
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    await ScheduledNotification.updateMany({ sourceId: new mongoose.Types.ObjectId(id), dedupeKey: /:-120:/ }, { $set: { status: "sending", claimedAt: new Date("2026-12-07T04:00:00.000Z") } });
    const totals = await run(due);
    expect(totals).toMatchObject({ recovered: 2, claimed: 2, sent: 2 });
    expect((await rowsOf(id, "sent")).every((row) => row.attempts === 2)).toBe(true);
  });

  it("re-validates at dispatch time: project on hold, email opt-out, absent person", async () => {
    // Site reminders only (the checklist pass has its own tests).
    session.user = manager;
    await getRules();
    await ReminderRule.updateOne({ companyId: A.companyId, projectId: null, event: "checklist_incomplete" }, { $set: { isActive: false } });
    const id = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-08", startTime: "07:30" });
    await User.updateOne({ _id: worker.id }, { $set: { "notificationPrefs.email": false } });
    expect(await run(due)).toMatchObject({ sent: 1, cancelled: 1 });
    expect((await ScheduledNotification.findOne({ dedupeKey: `assign:${id}:start:-120:email:2026-12-07` }).lean<{ status: string; lastError: string }>())).toMatchObject({ status: "cancelled", lastError: "opted_out" });

    // An absence written without the workflow (no listener ran) is still honoured.
    await makeAbsence({ companyId: A.companyId, userId: worker.id, status: "approved", startDate: "2026-12-07", endDate: "2026-12-07" });
    expect(await run(new Date("2026-12-07T05:30:10.000Z"))).toMatchObject({ sent: 0, cancelled: 2 });

    await Project.updateOne({ _id: projectA }, { $set: { status: "on_hold" } });
    const totals = await run(new Date("2026-12-08T04:30:10.000Z"));
    expect(totals).toMatchObject({ claimed: 2, sent: 0, cancelled: 2 });
    expect((await ScheduledNotification.findOne({ dedupeKey: `assign:${id}:start:-120:push:2026-12-08` }).lean<{ lastError: string }>())?.lastError).toBe("project_not_active");
  });

  it("SMS is planned only for companies with the option, and delivered only with prefs + phone (provider disabled → cancelled)", async () => {
    await ReminderRule.create({ companyId: A.companyId, projectId: null, event: "assignment_start", offsetsMinutes: [120], channels: ["sms"], recipients: "assignees", isActive: true });
    const withoutOption = await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    expect(await rowsOf(withoutOption)).toEqual([]);
    await CompanySettings.updateOne({ companyId: A.companyId }, { $set: { smsEnabled: true } }, { upsert: true });
    await scheduleForAssignment(A.companyId, withoutOption);
    expect((await rowsOf(withoutOption)).map((row) => row.channel)).toEqual(["sms"]);
    expect(await run(due)).toMatchObject({ cancelled: 1 });
    expect((await rowsOf(withoutOption))[0]).toMatchObject({ status: "cancelled", lastError: "opted_out" });
    await User.updateOne({ _id: worker.id }, { $set: { "notificationPrefs.sms": true, phone: "+352621000111" } });
    await ScheduledNotification.updateMany({}, { $set: { status: "pending" } });
    expect(await run(due)).toMatchObject({ cancelled: 1 });
    expect((await rowsOf(withoutOption))[0]).toMatchObject({ lastError: "sms_disabled" });
  });

  it("checklist reminders are computed at dispatch time, sent once to the supervisor, and not when the checklist is completed", async () => {
    await subscribe(supervisor.id, A.companyId);
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: worker.id, createdBy: manager.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "09:00" });
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: supervisor.id, createdBy: manager.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "08:30" });
    // Earliest start 08:30 CET = 07:30Z → the 60-minute reminder is due at 06:30Z.
    expect(await run(new Date("2026-12-07T06:20:00.000Z"))).toMatchObject({ checklistQueued: 0 });
    const totals = await run(new Date("2026-12-07T06:30:05.000Z"));
    expect(totals).toMatchObject({ checklistQueued: 1 });
    const rows = await ScheduledNotification.find({ sourceType: "checklist" }).lean<Array<Record<string, unknown>>>();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "sent", channel: "push", event: "checklist_incomplete", day: "2026-12-07", dedupeKey: `checklist:${projectA}:2026-12-07:-60:push:${supervisor.id}` });
    expect(String(rows[0].userId)).toBe(supervisor.id);
    expect(getPushOutbox().map((item) => item.payload.title)).toEqual(["Checklist not completed on PRJ-A-1"]);
    expect(getPushOutbox()[0].payload.body).toContain("13 required item(s)");
    expect(await Notification.countDocuments({ userId: supervisor.id, type: "checklist_reminder" })).toBe(1);

    expect(await run(new Date("2026-12-07T06:35:00.000Z"))).toMatchObject({ checklistQueued: 0, claimed: 0 });

    await ScheduledNotification.deleteMany({});
    await makeProjectChecklist({ companyId: A.companyId, projectId: projectA, date: "2026-12-07", status: "completed", items: [{ itemId: "a", category: "safety", label: "Helmets", required: true, confirmed: true }] });
    expect(await run(new Date("2026-12-07T06:31:00.000Z"))).toMatchObject({ checklistQueued: 0 });
  });

  it("checklist reminders: managers when the site has no supervisor; nothing once the site has started", async () => {
    await Project.updateOne({ _id: projectA }, { $set: { supervisorId: null } });
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: worker.id, createdBy: manager.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "08:30" });
    expect(await run(new Date("2026-12-07T07:31:00.000Z"))).toMatchObject({ checklistQueued: 0 });
    await run(new Date("2026-12-07T06:31:00.000Z"));
    const recipients = (await ScheduledNotification.find({ sourceType: "checklist" }).lean<Array<{ userId: unknown }>>()).map((row) => String(row.userId)).sort();
    expect(recipients).toEqual([A.admin.id, manager.id].sort());
  });

  it("dispatches 500 due rows in less than 30 seconds", async () => {
    const users = await User.insertMany(
      Array.from({ length: 50 }, (_, index) => ({ name: `Crew ${index}`, email: `crew-${index}@fanout.test`, password: "Password-123!", role: "technician", companyId: A.companyId, locale: "en" }))
    );
    await ScheduledNotification.insertMany(
      Array.from({ length: 500 }, (_, index) => ({
        companyId: A.companyId,
        userId: users[index % users.length]._id,
        channel: index % 2 === 0 ? "in_app" : "email",
        sendAt: new Date("2026-12-07T04:00:00.000Z"),
        dedupeKey: `bulk:${index}`,
        payload: { title: "Bulk", body: "Reminder", url: "/field" },
      }))
    );
    const started = Date.now();
    const totals = await run(due);
    expect(totals).toMatchObject({ claimed: 500, sent: 500 });
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);
});

describe("cron route + indexes", () => {
  const cron = (headers: Record<string, string>, query = "") => cronGet(new NextRequest(new URL(`/api/cron/construction-reminders${query}`, "http://localhost"), { headers }));

  it("401 without or with a wrong secret; 200 with the totals and the test-only asOf clock", async () => {
    process.env.CRON_SECRET = "cron-secret";
    expect((await cron({})).status).toBe(401);
    expect((await cron({ "x-cron-secret": "nope" })).status).toBe(401);
    await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    const response = await cron({ authorization: "Bearer cron-secret" }, "?asOf=2026-12-07T04:30:10.000Z");
    expect(response.status).toBe(200);
    expect((await response.json()).totals).toMatchObject({ ran: true, claimed: 2, sent: 2 });
  });

  it("the queue, rescheduling and rule lookups use indexes", async () => {
    await assign({ userId: worker.id, startDate: "2026-12-07", endDate: "2026-12-07", startTime: "07:30" });
    const queue = await expectIndexUsed(ScheduledNotification, { status: "pending", sendAt: { $lte: new Date() } }, { sendAt: 1 });
    expect(queue.indexes).toContain("status_1_sendAt_1");
    expect(queue.stages).not.toContain("SORT");
    const scope = await expectIndexUsed(ScheduledNotification, { companyId: A.companyId, sourceType: "assignment", sourceId: new mongoose.Types.ObjectId(), status: "pending" });
    expect(scope.indexes).toContain("companyId_1_sourceType_1_sourceId_1_status_1");
    const dedupe = await expectIndexUsed(ScheduledNotification, { companyId: A.companyId, dedupeKey: { $in: ["a", "b"] } });
    expect(dedupe.indexes).toContain("scheduled_notification_company_dedupe");
    const rules = await expectIndexUsed(ReminderRule, { companyId: A.companyId, projectId: null, event: "assignment_start" });
    expect(rules.indexes).toContain("reminder_rule_company_project_event");
  });
});
