/**
 * M03/B2: the M02 workflow automation "create_task" now creates a real Task. The Task module is registered by
 * the transition route's module graph (lib/tasks/register-workflow-task-creator.ts, M03-D2).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Notification from "@/db/models/Notification";
import Quote from "@/db/models/Quote";
import Task from "@/db/models/Task";
import User from "@/db/models/User";
import { POST as transitionRoute } from "@/app/api/workflows/transition/route";
import { makeClient, makeProject, makeQuote, makeUser, makeWorkflowDefinition } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha");
  session.user = A.admin;
});

const createTaskAutomation = (extra: Record<string, unknown> = {}) => [
  {
    trigger: { onEnterStep: "approved" },
    action: { type: "create_task" as const, taskTitle: { en: "Call the client", fr: "Appeler le client" }, taskDueInDays: 2, ...extra },
  },
];

const transition = (entity: string, recordId: unknown, comment?: string) =>
  transitionRoute(request("/api/workflows/transition", "POST", { entity, recordId: String(recordId), to: "approved", ...(comment ? { comment } : {}) }));

describe("create_task automation (M02 hook, active since M03/B2)", () => {
  it("creates a task related to the quote, in the assignee's locale, due in N days, and notifies the assignee", async () => {
    const assignee = await makeUser({ companyId: A.companyId, role: "technician", locale: "en" });
    await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, automations: createTaskAutomation({ taskAssigneeId: assignee._id }) });
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, sequence: 3 });
    await Quote.updateOne({ _id: quote._id }, { $set: { workflowStep: "to_approve" } });

    const before = Date.now();
    const response = await transition("quote", quote._id, "ok");
    expect(response.status).toBe(200);

    const task = await Task.findOne({ companyId: A.companyId }).lean();
    expect(task).toMatchObject({ title: "Call the client", relatedType: "quote", source: "workflow", status: "todo" });
    expect(String(task?.relatedId)).toBe(String(quote._id));
    expect(String(task?.assigneeId)).toBe(String(assignee._id));
    expect(String(task?.createdBy)).toBe(A.admin.id);
    expect(task?.projectId).toBeNull();
    expect(new Date(task?.dueDate).getTime()).toBeGreaterThanOrEqual(before + 2 * DAY - 1000);
    expect(await Notification.countDocuments({ userId: assignee._id, type: "task_assigned" })).toBe(1);

    const [audit] = await AuditLog.find({ companyId: A.companyId, action: "workflow.automation" }).lean();
    expect(audit.newValue).toMatchObject({ status: "success", reason: `task:${String(task?._id)}` });
  });

  it("on a project record: the task belongs to the project; no assignee → title in the actor's locale", async () => {
    await User.updateOne({ _id: A.admin.id }, { $set: { locale: "fr" } });
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "project",
      steps: [
        { key: "to_approve", label: { en: "To approve", fr: "À valider" }, order: 0, isInitial: true },
        { key: "approved", label: { en: "Approved", fr: "Validé" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "to_approve", to: "approved" }],
      automations: createTaskAutomation(),
    });
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-2026-001" });

    expect((await transition("project", project._id)).status).toBe(200);
    const task = await Task.findOne({ companyId: A.companyId }).lean();
    expect(task).toMatchObject({ title: "Appeler le client", relatedType: "project", assigneeId: null });
    expect(String(task?.projectId)).toBe(String(project._id));
    expect(String(task?.relatedId)).toBe(String(project._id));
    expect(await Notification.countDocuments({ type: "task_assigned" })).toBe(0);
  });

  it("a task record's automation creates a follow-up task related to it (relatedType task, M03-D14)", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "task",
      steps: [
        { key: "to_approve", label: { en: "To approve", fr: "À valider" }, order: 0, isInitial: true },
        { key: "approved", label: { en: "Approved", fr: "Validé" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "to_approve", to: "approved" }],
      automations: createTaskAutomation({ taskTitle: { en: "", fr: "Contrôle" } }),
    });
    const parent = await Task.create({ companyId: A.companyId, title: "Parent", createdBy: new mongoose.Types.ObjectId(A.admin.id) });
    expect((await transition("task", parent._id)).status).toBe(200);
    const child = await Task.findOne({ companyId: A.companyId, relatedType: "task" }).lean();
    expect(child?.title).toBe("Contrôle");
    expect(String(child?.relatedId)).toBe(String(parent._id));
  });
});
