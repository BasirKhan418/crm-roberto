/**
 * M02/B8: workflow automations (notify users / roles, create task before and after M03, failures).
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import ActivityLog from "@/db/models/Activity";
import AuditLog from "@/db/models/AuditLog";
import Notification from "@/db/models/Notification";
import Quote from "@/db/models/Quote";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { transitionRecord } from "@/db/repository/workflow";
import { getWorkflowStepHeadline } from "@/lib/i18n/messages";
import { registerWorkflowTaskCreator, runAutomations, type WorkflowTaskRequest } from "@/lib/workflows/automations";
import { makeClient, makeQuote, makeUser, makeWorkflowDefinition } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await WorkflowDefinition.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
});
afterEach(() => {
  registerWorkflowTaskCreator(null);
});

type Automation = Parameters<typeof makeWorkflowDefinition>[0]["automations"];

async function setup(automations: Automation) {
  const def = await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, automations });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, sequence: 7 });
  await Quote.updateOne({ _id: quote._id }, { $set: { workflowStep: "to_approve" } });
  return { def, quote };
}

const approve = (quoteId: unknown) =>
  transitionRecord({
    companyId: A.companyId,
    entity: "quote",
    recordId: String(quoteId),
    to: "approved",
    comment: "ok",
    userId: A.admin.id,
    role: "administrator",
    hasEditPermission: true,
  });

async function automationAudits() {
  return AuditLog.find({ companyId: A.companyId, action: "workflow.automation" }).sort({ performedAt: 1 }).lean();
}

describe("notify_users", () => {
  it("notifies same-company users (bell entry + Notification); foreign users are skipped and logged", async () => {
    const colleague = await makeUser({ companyId: A.companyId, role: "manager" });
    await User.updateOne({ _id: colleague._id }, { $set: { locale: "en" } });
    const foreigner = await makeUser({ companyId: B.companyId, role: "manager" });
    const { quote } = await setup([{ trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: [colleague._id, foreigner._id] } }]);

    const result = await approve(quote._id);
    expect(result.success).toBe(true);

    const bell = await ActivityLog.find({ action: "workflow_automation" }).lean();
    expect(bell.map((row) => String(row.user))).toEqual([String(colleague._id)]);
    expect(bell[0]).toMatchObject({ entityType: "quote", entityName: quote.quoteNumber, metadata: { entity: "quote", stepKey: "approved" } });
    expect(String(bell[0].companyId)).toBe(String(A.companyId));

    const notifications = await Notification.find({ type: "workflow_automation" }).lean();
    expect(notifications.map((row) => String(row.userId))).toEqual([String(colleague._id)]);
    expect(notifications[0].title).toBe("Quote moved to step “Approved”");
    expect(await Notification.countDocuments({ userId: foreigner._id })).toBe(0);

    const [audit] = await automationAudits();
    expect(audit.fieldName).toBe("notify_users");
    expect(audit.newValue).toMatchObject({ step: "approved", status: "success", notified: [String(colleague._id)], skippedUserIds: [String(foreigner._id)] });
  });

  it("suspended or revoked members are not notified", async () => {
    const suspended = await makeUser({ companyId: A.companyId, role: "manager" });
    await User.updateOne({ _id: suspended._id }, { $set: { account_status: "suspended" } });
    const revoked = await makeUser({ companyId: A.companyId, role: "manager" });
    await User.updateOne({ _id: revoked._id }, { $set: { accessRevokedAt: new Date() } });
    const { quote } = await setup([{ trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: [suspended._id, revoked._id] } }]);
    await approve(quote._id);
    expect(await Notification.countDocuments({ type: "workflow_automation" })).toBe(0);
  });
});

describe("notify_roles", () => {
  it("resolves the active users of those roles in the company only (French title for French users)", async () => {
    const managerA = await makeUser({ companyId: A.companyId, role: "manager" });
    await User.updateOne({ _id: managerA._id }, { $set: { locale: "fr" } });
    const secretaryA = await makeUser({ companyId: A.companyId, role: "secretary" });
    const managerB = await makeUser({ companyId: B.companyId, role: "manager" });
    const { quote } = await setup([{ trigger: { onEnterStep: "approved" }, action: { type: "notify_roles", roles: ["manager"] } }]);

    await approve(quote._id);
    const notified = (await Notification.find({ type: "workflow_automation" }).lean()).map((row) => String(row.userId));
    expect(notified).toEqual([String(managerA._id)]);
    expect(notified).not.toContain(String(secretaryA._id));
    expect(notified).not.toContain(String(managerB._id));
    expect((await Notification.findOne({ userId: managerA._id }).lean())?.title).toBe("Devis : passage à l’étape « Validé »");
  });
});

describe("create_task", () => {
  it("is skipped cleanly before M03 with the audit reason task_module_unavailable", async () => {
    const { quote } = await setup([
      { trigger: { onEnterStep: "approved" }, action: { type: "create_task", taskTitle: { en: "Call client", fr: "Appeler le client" }, taskDueInDays: 2 } },
    ]);
    const result = await approve(quote._id);
    expect(result.success).toBe(true);
    const [audit] = await automationAudits();
    expect(audit.newValue).toMatchObject({ step: "approved", status: "skipped", reason: "task_module_unavailable" });
  });

  it("calls the registered Task module with a same-company assignee and the due date", async () => {
    const assignee = await makeUser({ companyId: A.companyId, role: "technician" });
    const requests: WorkflowTaskRequest[] = [];
    registerWorkflowTaskCreator(async (request) => {
      requests.push(request);
      return { taskId: "64b0000000000000000000aa" };
    });
    const { quote } = await setup([
      {
        trigger: { onEnterStep: "approved" },
        action: { type: "create_task", taskTitle: { en: "Call client", fr: "Appeler" }, taskAssigneeId: assignee._id, taskDueInDays: 3 },
      },
    ]);
    const before = Date.now();
    await approve(quote._id);

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ entity: "quote", title: { en: "Call client", fr: "Appeler" }, recordName: quote.quoteNumber });
    expect(String(requests[0].companyId)).toBe(String(A.companyId));
    expect(String(requests[0].recordId)).toBe(String(quote._id));
    expect(String(requests[0].assigneeId)).toBe(String(assignee._id));
    expect(requests[0].dueDate!.getTime()).toBeGreaterThanOrEqual(before + 3 * 86_400_000 - 1000);
    expect((await automationAudits())[0].newValue).toMatchObject({ status: "success", reason: "task:64b0000000000000000000aa" });
  });

  it("an assignee from another company is refused (skipped, no task)", async () => {
    const foreigner = await makeUser({ companyId: B.companyId, role: "technician" });
    let calls = 0;
    registerWorkflowTaskCreator(async () => {
      calls += 1;
      return { taskId: "x" };
    });
    const { quote } = await setup([
      { trigger: { onEnterStep: "approved" }, action: { type: "create_task", taskTitle: { en: "T", fr: "T" }, taskAssigneeId: foreigner._id } },
    ]);
    await approve(quote._id);
    expect(calls).toBe(0);
    expect((await automationAudits())[0].newValue).toMatchObject({ status: "skipped", reason: "assignee_not_in_company" });
  });
});

describe("failures and selection", () => {
  it("a failing automation is audited as failed, the next one still runs and the transition stays", async () => {
    const manager = await makeUser({ companyId: A.companyId, role: "manager" });
    registerWorkflowTaskCreator(async () => {
      throw new Error("task store down");
    });
    const { quote } = await setup([
      { trigger: { onEnterStep: "approved" }, action: { type: "create_task", taskTitle: { en: "T", fr: "T" } } },
      { trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: [manager._id] } },
    ]);
    const result = await approve(quote._id);
    expect(result.success).toBe(true);
    expect((await Quote.findOne({ _id: quote._id }).lean())?.workflowStep).toBe("approved");
    const audits = await automationAudits();
    expect(audits.map((row) => (row.newValue as { status: string }).status)).toEqual(["failed", "success"]);
    expect(audits[0].newValue).toMatchObject({ reason: "task store down" });
    expect(await Notification.countDocuments({ userId: manager._id })).toBe(1);
  });

  it("only active automations of the entered step run", async () => {
    const manager = await makeUser({ companyId: A.companyId, role: "manager" });
    const { quote } = await setup([
      { trigger: { onEnterStep: "sent" }, action: { type: "notify_users", userIds: [manager._id] } },
      { trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: [manager._id] }, isActive: false },
    ]);
    await approve(quote._id);
    expect(await Notification.countDocuments({})).toBe(0);
    expect(await automationAudits()).toHaveLength(0);
  });

  it("runAutomations returns [] when nothing matches and never throws on an unknown action", async () => {
    const record = { _id: new mongoose.Types.ObjectId(), name: "DEV-1" };
    const def = { steps: [{ key: "a", label: { en: "A", fr: "A" }, order: 0 }], transitions: [] };
    expect(await runAutomations({ companyId: A.companyId, entity: "quote", record, def, toStep: "a", actorId: A.admin.id })).toEqual([]);
    const runs = await runAutomations({
      companyId: A.companyId,
      entity: "quote",
      record,
      def: { ...def, automations: [{ trigger: { onEnterStep: "a" }, action: { type: "send_fax" } }] },
      toStep: "a",
      actorId: A.admin.id,
    });
    expect(runs).toEqual([{ index: 0, type: "send_fax", status: "skipped", reason: "unknown_action" }]);
  });
});

describe("bell headline", () => {
  it.each([
    ["en", { entity: "invoice", stepLabel: { en: "Checked", fr: "Vérifiée" } }, "Invoice moved to step “Checked”"],
    ["fr", { entity: "client", stepLabel: { en: "Won", fr: "Gagné" } }, "Client : passage à l’étape « Gagné »"],
    ["fr", { entity: "supplier", stepLabel: { en: "Only English" } }, "Fournisseur : passage à l’étape « Only English »"],
    ["en", { entity: "unknown" }, "Record moved to a new step"],
    ["en", null, "Record moved to a new step"],
  ] as const)("%s %j", (locale, metadata, expected) => {
    expect(getWorkflowStepHeadline(locale, metadata as Record<string, unknown> | null)).toBe(expected);
  });
});
