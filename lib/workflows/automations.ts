/**
 * M02/B8: workflow automations, run after a record ENTERS a step (POST /api/workflows/transition).
 * - notify_users / notify_roles: one bell entry (ActivityLog, read by components/notifications-bell.tsx)
 *   plus one Notification (type "workflow_automation") per recipient, exactly like the reminder pass.
 *   Recipients must be active members of the SAME company; anything else is skipped and logged.
 * - create_task: delegated to the Task module registered by M03 (registerWorkflowTaskCreator). Until then
 *   the automation is skipped with reason "task_module_unavailable".
 * Every automation writes one AuditLog entry (action "workflow.automation"). A failing automation never
 * throws and never undoes the transition.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Notification from "@/db/models/Notification";
import User from "@/db/models/User";
import { createActivityLog } from "@/db/repository/activity";
import { recordAuditLog, type AuditEntity } from "@/db/repository/audit";
import { getWorkflowStepHeadline } from "@/lib/i18n/messages";

import type { WorkflowAutomationLike, WorkflowDefinitionLike, WorkflowEntity } from "./constants";
import { findStep } from "./engine";

export type AutomationStatus = "success" | "skipped" | "failed";
export type AutomationRun = {
  index: number;
  type: string;
  status: AutomationStatus;
  reason?: string;
  notified?: string[];
  skippedUserIds?: string[];
};

export type WorkflowTaskRequest = {
  companyId: mongoose.Types.ObjectId;
  entity: WorkflowEntity;
  recordId: mongoose.Types.ObjectId;
  recordName: string;
  title: { en: string | null; fr: string | null };
  assigneeId: mongoose.Types.ObjectId | null;
  dueDate: Date | null;
  createdBy: mongoose.Types.ObjectId;
};
export type WorkflowTaskCreator = (request: WorkflowTaskRequest) => Promise<{ taskId: string }>;

let taskCreator: WorkflowTaskCreator | null = null;

/** M03 registers the Task module here (creates a Task linked to the record: relatedType = entity, relatedId). */
export function registerWorkflowTaskCreator(creator: WorkflowTaskCreator | null) {
  taskCreator = creator;
}

/** Entities whose notifications also appear in the bell (ActivityLog.entityType). M03/B2 adds project and task. */
const ACTIVITY_ENTITY_TYPES = new Set(["client", "supplier", "quote", "invoice", "project", "task"]);
const DAY_MS = 24 * 60 * 60 * 1000;

type RecipientRow = { _id: mongoose.Types.ObjectId; locale?: string | null };

/** Active (not suspended, not revoked) members of the company among `filter`. */
async function activeCompanyUsers(companyId: mongoose.Types.ObjectId, filter: Record<string, unknown>): Promise<RecipientRow[]> {
  return User.find({
    ...filter,
    companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
  })
    .select("_id locale")
    .lean<RecipientRow[]>();
}

function toObjectIds(values: unknown[] | undefined): mongoose.Types.ObjectId[] {
  return (values ?? [])
    .map((value) => String(value))
    .filter((value) => mongoose.Types.ObjectId.isValid(value))
    .map((value) => new mongoose.Types.ObjectId(value));
}

async function notify(params: {
  companyId: mongoose.Types.ObjectId;
  entity: WorkflowEntity;
  record: { _id: mongoose.Types.ObjectId; name: string };
  stepKey: string;
  stepLabel: { en: string; fr: string };
  workflowName?: { en: string; fr: string };
  recipients: RecipientRow[];
}): Promise<string[]> {
  const metadata = {
    entity: params.entity,
    stepKey: params.stepKey,
    stepLabel: params.stepLabel,
    workflowName: params.workflowName ?? null,
  };
  const notified: string[] = [];
  for (const recipient of params.recipients) {
    const userId = String(recipient._id);
    const locale = recipient.locale === "en" ? "en" : "fr";
    if (ACTIVITY_ENTITY_TYPES.has(params.entity)) {
      await createActivityLog(
        userId,
        {
          action: "workflow_automation",
          entityType: params.entity as "client" | "supplier" | "quote" | "invoice" | "project" | "task",
          entityName: params.record.name || "-",
          entityId: String(params.record._id),
          metadata,
        },
        String(params.companyId)
      );
    }
    await Notification.create({
      companyId: params.companyId,
      userId: recipient._id,
      type: "workflow_automation",
      title: getWorkflowStepHeadline(locale, metadata),
      message: params.record.name || "-",
      ...(params.entity === "invoice" ? { invoiceId: params.record._id, invoiceNumber: params.record.name || null } : {}),
    });
    notified.push(userId);
  }
  return notified;
}

async function runOne(params: {
  automation: WorkflowAutomationLike;
  index: number;
  companyId: mongoose.Types.ObjectId;
  entity: WorkflowEntity;
  record: { _id: mongoose.Types.ObjectId; name: string };
  def: WorkflowDefinitionLike;
  toStep: string;
  actorId: mongoose.Types.ObjectId;
}): Promise<AutomationRun> {
  const { automation, index } = params;
  const action = automation.action;
  const step = findStep(params.def, params.toStep);
  const stepLabel = step?.label ?? { en: params.toStep, fr: params.toStep };

  if (action.type === "notify_users") {
    const requested = toObjectIds(action.userIds);
    const recipients = await activeCompanyUsers(params.companyId, { _id: { $in: requested } });
    const allowed = new Set(recipients.map((row) => String(row._id)));
    const skippedUserIds = requested.map(String).filter((id) => !allowed.has(id));
    if (skippedUserIds.length > 0) {
      console.warn("[workflow automation] skipped users outside the company or inactive", { companyId: String(params.companyId), skippedUserIds });
    }
    const notified = await notify({ ...params, stepKey: params.toStep, stepLabel, workflowName: params.def.name, recipients });
    return { index, type: action.type, status: "success", notified, skippedUserIds };
  }

  if (action.type === "notify_roles") {
    const roles = (action.roles ?? []).filter((role) => typeof role === "string");
    const recipients = roles.length > 0 ? await activeCompanyUsers(params.companyId, { role: { $in: roles } }) : [];
    const notified = await notify({ ...params, stepKey: params.toStep, stepLabel, workflowName: params.def.name, recipients });
    return { index, type: action.type, status: "success", notified };
  }

  if (action.type === "create_task") {
    if (!taskCreator) return { index, type: action.type, status: "skipped", reason: "task_module_unavailable" };
    const [assignee] = toObjectIds(action.taskAssigneeId ? [action.taskAssigneeId] : []);
    let assigneeId: mongoose.Types.ObjectId | null = null;
    if (assignee) {
      const rows = await activeCompanyUsers(params.companyId, { _id: assignee });
      if (rows.length === 0) return { index, type: action.type, status: "skipped", reason: "assignee_not_in_company" };
      assigneeId = assignee;
    }
    const days = typeof action.taskDueInDays === "number" ? action.taskDueInDays : null;
    const created = await taskCreator({
      companyId: params.companyId,
      entity: params.entity,
      recordId: params.record._id,
      recordName: params.record.name,
      title: { en: action.taskTitle?.en ?? null, fr: action.taskTitle?.fr ?? null },
      assigneeId,
      dueDate: days === null ? null : new Date(Date.now() + days * DAY_MS),
      createdBy: params.actorId,
    });
    return { index, type: action.type, status: "success", reason: `task:${created.taskId}` };
  }

  return { index, type: String(action.type), status: "skipped", reason: "unknown_action" };
}

export async function runAutomations(params: {
  companyId: string | mongoose.Types.ObjectId;
  entity: WorkflowEntity;
  record: { _id: mongoose.Types.ObjectId; name: string };
  def: WorkflowDefinitionLike;
  toStep: string;
  actorId: string;
}): Promise<AutomationRun[]> {
  const automations = (params.def.automations ?? [])
    .map((automation, index) => ({ automation, index }))
    .filter(({ automation }) => automation.isActive !== false && automation.trigger?.onEnterStep === params.toStep);
  if (automations.length === 0) return [];

  await ConnectDb();
  const companyId = typeof params.companyId === "string" ? new mongoose.Types.ObjectId(params.companyId) : params.companyId;
  const actorId = new mongoose.Types.ObjectId(params.actorId);
  const runs: AutomationRun[] = [];

  for (const { automation, index } of automations) {
    let run: AutomationRun;
    try {
      run = await runOne({ automation, index, companyId, entity: params.entity, record: params.record, def: params.def, toStep: params.toStep, actorId });
    } catch (error) {
      console.error("[workflow automation] failed", { companyId: String(companyId), index, error });
      run = { index, type: String(automation.action?.type), status: "failed", reason: error instanceof Error ? error.message.slice(0, 200) : "error" };
    }
    runs.push(run);
    try {
      await recordAuditLog({
        entityType: params.entity as AuditEntity,
        entityId: String(params.record._id),
        companyId: String(companyId),
        action: "workflow.automation",
        performedBy: params.actorId,
        fieldName: run.type,
        newValue: { step: params.toStep, ...run },
        source: "system",
      });
    } catch (error) {
      console.error("[workflow automation] audit failed", { companyId: String(companyId), index, error });
    }
  }
  return runs;
}
