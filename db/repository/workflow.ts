/**
 * M02/B7: workflow definitions and record transitions. Every function takes companyId first and every
 * query is filtered by it (00-GROUND-RULES §3). Workflow steps are ADDITIONAL to the records' status
 * fields (Quote.status, Invoice.status… are never touched here).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { recordAuditLog, recordEntityFieldDiff, type AuditEntity } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { loadTenantScope } from "@/lib/company-scope";
import { recordModelFor } from "@/lib/custom-fields/entity-models";
import { createI18nKey } from "@/lib/i18n/messages";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import type { ProjectStatusValue } from "@/lib/projects/status";
import { projectStep, statusForStep } from "@/lib/projects/step-status";
import { runAutomations } from "@/lib/workflows/automations";
import type {
  WorkflowAutomationLike,
  WorkflowDefinitionLike,
  WorkflowEntity,
  WorkflowHistoryEntry,
  WorkflowStepLike,
  WorkflowTransitionLike,
} from "@/lib/workflows/constants";
import { canTransition, effectiveStep, initialStep, validateDefinition, withFreeMoves } from "@/lib/workflows/engine";
import type { CreateWorkflowInput, UpdateWorkflowInput } from "@/validators/workflow.schema";

export type WorkflowRecord = WorkflowDefinitionLike & {
  _id: mongoose.Types.ObjectId;
  companyId: mongoose.Types.ObjectId;
  entity: WorkflowEntity;
  name: { en: string; fr: string };
  isActive: boolean;
  steps: WorkflowStepLike[];
  transitions: WorkflowTransitionLike[];
  automations: WorkflowAutomationLike[];
  createdBy?: mongoose.Types.ObjectId | null;
  updatedBy?: mongoose.Types.ObjectId | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Failure = { success: false; status: number; message: string; field?: string };
type Result<T> = { success: true; data: T } | Failure;
type IdLike = string | mongoose.Types.ObjectId;

const fail = (status: number, key: string, field?: string): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
});

function oid(value: IdLike): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

/** Owner field of each entity's legacy model, for scopedFilter (lib/tenant.ts). */
const OWNER_FIELD: Record<WorkflowEntity, string> = {
  client: "user",
  supplier: "user",
  quote: "user",
  invoice: "userId",
  project: "createdBy",
  task: "createdBy",
};

/** Audit entity of each workflow entity (AuditLog.entityType). */
function auditEntityOf(entity: WorkflowEntity): AuditEntity {
  return entity as AuditEntity;
}

function definitionSnapshot(def: Partial<WorkflowRecord>): Record<string, unknown> {
  return { name: def.name, steps: def.steps, transitions: def.transitions, automations: def.automations };
}

function sortSteps<T extends { order: number }>(steps: T[]): T[] {
  return [...steps].sort((a, b) => a.order - b.order);
}

export async function listWorkflows(params: {
  companyId: IdLike;
  entity?: WorkflowEntity;
  activeOnly?: boolean;
}): Promise<WorkflowRecord[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: oid(params.companyId) };
  if (params.entity) filter.entity = params.entity;
  if (params.activeOnly) filter.isActive = true;
  return WorkflowDefinition.find(filter).sort({ entity: 1, isActive: -1, updatedAt: -1 }).lean<WorkflowRecord[]>();
}

export async function getWorkflow(params: { companyId: IdLike; id: string }): Promise<WorkflowRecord | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  return WorkflowDefinition.findOne({ _id: oid(params.id), companyId: oid(params.companyId) }).lean<WorkflowRecord | null>();
}

/** The company's active workflow for `entity`, or null (records then use their standard statuses only). */
export async function getActiveWorkflow(companyId: IdLike, entity: WorkflowEntity): Promise<WorkflowRecord | null> {
  await ConnectDb();
  return WorkflowDefinition.findOne({ companyId: oid(companyId), entity, isActive: true }).lean<WorkflowRecord | null>();
}

/**
 * Workflow fields for a NEW record: the initial step of the entity's active workflow (with a first
 * history entry), or no step. Client-sent workflowStep / workflowHistory are always replaced.
 */
export async function initialWorkflowFields(params: {
  companyId: IdLike | null | undefined;
  entity: WorkflowEntity;
  userId?: IdLike | null;
  /** A record that starts further along (a project created from a signed quote): the step to start in, when there is one. */
  startAt?: (def: WorkflowRecord) => string | null;
}): Promise<{ workflowStep: string | null; workflowHistory: WorkflowHistoryEntry[] }> {
  if (!params.companyId) return { workflowStep: null, workflowHistory: [] };
  const def = await getActiveWorkflow(params.companyId, params.entity);
  const start = def ? ((params.startAt ? params.startAt(def) : null) ?? initialStep(def)?.key ?? null) : null;
  if (!start) return { workflowStep: null, workflowHistory: [] };
  const by = params.userId && mongoose.Types.ObjectId.isValid(String(params.userId)) ? oid(String(params.userId)) : null;
  return { workflowStep: start, workflowHistory: [{ from: null, to: start, by, at: new Date(), comment: null }] };
}

/** M02/B7 shared create hook: returns `payload` with the workflow fields of a new record. */
export async function applyInitialWorkflowStep<T extends Record<string, unknown>>(params: {
  companyId: IdLike | null | undefined;
  entity: WorkflowEntity;
  payload: T;
  userId?: IdLike | null;
  startAt?: (def: WorkflowRecord) => string | null;
}): Promise<T & { workflowStep: string | null; workflowHistory: WorkflowHistoryEntry[] }> {
  const fields = await initialWorkflowFields(params);
  return { ...params.payload, ...fields };
}

/** Runs `work` in a transaction (the in-memory test replica set and Atlas both support them). */
async function inTransaction<T>(work: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result as T;
  } finally {
    await session.endSession();
  }
}

async function auditActivation(params: {
  companyId: mongoose.Types.ObjectId;
  userId: string;
  activated?: WorkflowRecord | null;
  deactivated: Array<{ _id: mongoose.Types.ObjectId; entity: string }>;
  ipAddress?: string | null;
}) {
  for (const previous of params.deactivated) {
    await recordAuditLog({
      entityType: "workflow",
      entityId: String(previous._id),
      companyId: String(params.companyId),
      action: "deactivated",
      performedBy: params.userId,
      fieldName: "isActive",
      oldValue: true,
      newValue: false,
      ipAddress: params.ipAddress,
    });
  }
  if (params.activated) {
    await recordAuditLog({
      entityType: "workflow",
      entityId: String(params.activated._id),
      companyId: String(params.companyId),
      action: "activated",
      performedBy: params.userId,
      fieldName: "isActive",
      oldValue: false,
      newValue: true,
      ipAddress: params.ipAddress,
    });
  }
}

export async function createWorkflow(params: {
  companyId: IdLike;
  userId: string;
  payload: CreateWorkflowInput;
  ipAddress?: string | null;
}): Promise<Result<WorkflowRecord>> {
  await ConnectDb();
  await WorkflowDefinition.init();
  const companyId = oid(params.companyId);
  const { payload } = params;
  const doc = {
    companyId,
    entity: payload.entity,
    name: payload.name,
    isActive: payload.isActive,
    steps: sortSteps(payload.steps),
    transitions: payload.transitions,
    automations: payload.automations,
    createdBy: oid(params.userId),
    updatedBy: oid(params.userId),
  };

  let deactivated: Array<{ _id: mongoose.Types.ObjectId; entity: string }> = [];
  let created: WorkflowRecord;
  try {
    created = await inTransaction(async (session) => {
      if (payload.isActive) {
        deactivated = await WorkflowDefinition.find({ companyId, entity: payload.entity, isActive: true })
          .select("_id entity")
          .session(session)
          .lean<Array<{ _id: mongoose.Types.ObjectId; entity: string }>>();
        await WorkflowDefinition.updateMany(
          { companyId, entity: payload.entity, isActive: true },
          { $set: { isActive: false, updatedBy: oid(params.userId) } },
          { session }
        );
      }
      const [row] = await WorkflowDefinition.create([doc], { session });
      return row.toObject() as unknown as WorkflowRecord;
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) return fail(409, "workflow.concurrentChange");
    throw error;
  }

  await recordAuditLog({
    entityType: "workflow",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.userId,
    fieldName: created.entity,
    newValue: definitionSnapshot(created),
    ipAddress: params.ipAddress,
  });
  await auditActivation({ companyId, userId: params.userId, activated: created.isActive ? created : null, deactivated, ipAddress: params.ipAddress });
  return { success: true, data: created };
}

/** Keys of `existing` steps that are gone from `next` and that some record of the company is in. */
async function stepsInUse(companyId: mongoose.Types.ObjectId, entity: WorkflowEntity, removed: string[]): Promise<string[]> {
  if (removed.length === 0) return [];
  const model = recordModelFor(entity);
  if (!model) return [];
  const scope = await loadTenantScope(companyId);
  const used: string[] = [];
  for (const key of removed) {
    const count = await model.countDocuments(scopedFilter(scope, OWNER_FIELD[entity], { workflowStep: key }), { limit: 1 });
    if (count > 0) used.push(key);
  }
  return used;
}

export async function updateWorkflow(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  payload: UpdateWorkflowInput;
  ipAddress?: string | null;
}): Promise<Result<WorkflowRecord>> {
  const companyId = oid(params.companyId);
  const existing = await getWorkflow({ companyId, id: params.id });
  if (!existing) return fail(404, "workflow.notFound");

  const { payload } = params;
  const merged: WorkflowDefinitionLike = {
    entity: existing.entity,
    name: payload.name ?? existing.name,
    steps: payload.steps ? sortSteps(payload.steps) : existing.steps,
    transitions: payload.transitions ?? existing.transitions,
    automations: payload.automations ?? existing.automations,
  };
  const validation = validateDefinition(merged);
  if (!validation.ok) return fail(400, validation.issues[0].code, validation.issues[0].path);

  // Editing an ACTIVE workflow: a step can only disappear when no record is currently in it.
  if (existing.isActive && payload.steps) {
    const nextKeys = new Set(payload.steps.map((step) => step.key));
    const removed = existing.steps.map((step) => step.key).filter((key) => !nextKeys.has(key));
    const used = await stepsInUse(companyId, existing.entity, removed);
    if (used.length > 0) return fail(409, "workflow.stepInUse", "steps");
  }

  const set: Record<string, unknown> = { updatedBy: oid(params.userId) };
  if (payload.name) set.name = payload.name;
  if (payload.steps) set.steps = merged.steps;
  if (payload.transitions) set.transitions = payload.transitions;
  if (payload.automations) set.automations = payload.automations;

  const updated = await WorkflowDefinition.findOneAndUpdate(
    { _id: existing._id, companyId },
    { $set: set },
    { returnDocument: "after", runValidators: true }
  ).lean<WorkflowRecord | null>();
  if (!updated) return fail(404, "workflow.notFound");

  await recordEntityFieldDiff({
    entityType: "workflow",
    entityId: String(updated._id),
    companyId: String(companyId),
    performedBy: params.userId,
    previous: definitionSnapshot(existing),
    next: definitionSnapshot(updated),
    ipAddress: params.ipAddress,
  });
  return { success: true, data: updated };
}

/**
 * Activates a workflow and deactivates the entity's previous active one, in one transaction (at most
 * one active workflow per entity per company; the partial unique index is the last safety net).
 */
export async function activateWorkflow(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  ipAddress?: string | null;
}): Promise<Result<WorkflowRecord>> {
  const companyId = oid(params.companyId);
  const existing = await getWorkflow({ companyId, id: params.id });
  if (!existing) return fail(404, "workflow.notFound");
  if (existing.isActive) return { success: true, data: existing };

  let deactivated: Array<{ _id: mongoose.Types.ObjectId; entity: string }> = [];
  let updated: WorkflowRecord | null;
  try {
    updated = await inTransaction(async (session) => {
      deactivated = await WorkflowDefinition.find({ companyId, entity: existing.entity, isActive: true, _id: { $ne: existing._id } })
        .select("_id entity")
        .session(session)
        .lean<Array<{ _id: mongoose.Types.ObjectId; entity: string }>>();
      await WorkflowDefinition.updateMany(
        { companyId, entity: existing.entity, isActive: true, _id: { $ne: existing._id } },
        { $set: { isActive: false, updatedBy: oid(params.userId) } },
        { session }
      );
      return WorkflowDefinition.findOneAndUpdate(
        { _id: existing._id, companyId },
        { $set: { isActive: true, updatedBy: oid(params.userId) } },
        { returnDocument: "after", session }
      ).lean<WorkflowRecord | null>();
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) return fail(409, "workflow.concurrentChange");
    throw error;
  }
  if (!updated) return fail(404, "workflow.notFound");

  await auditActivation({ companyId, userId: params.userId, activated: updated, deactivated, ipAddress: params.ipAddress });
  return { success: true, data: updated };
}

export async function deactivateWorkflow(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  ipAddress?: string | null;
}): Promise<Result<WorkflowRecord>> {
  const companyId = oid(params.companyId);
  const existing = await getWorkflow({ companyId, id: params.id });
  if (!existing) return fail(404, "workflow.notFound");
  if (!existing.isActive) return { success: true, data: existing };

  const updated = await WorkflowDefinition.findOneAndUpdate(
    { _id: existing._id, companyId },
    { $set: { isActive: false, updatedBy: oid(params.userId) } },
    { returnDocument: "after" }
  ).lean<WorkflowRecord | null>();
  if (!updated) return fail(404, "workflow.notFound");

  await auditActivation({ companyId, userId: params.userId, deactivated: [{ _id: updated._id, entity: updated.entity }], ipAddress: params.ipAddress });
  return { success: true, data: updated };
}

export type TransitionResult = {
  _id: mongoose.Types.ObjectId;
  entity: WorkflowEntity;
  workflowStep: string;
  workflowHistory: WorkflowHistoryEntry[];
};

type RecordRow = {
  _id: mongoose.Types.ObjectId;
  workflowStep?: string | null;
  fullName?: string | null;
  companyName?: string | null;
  quoteNumber?: string | null;
  invoiceNumber?: string | null;
  /** Projects: follows the step (lib/projects/step-status.ts). */
  status?: ProjectStatusValue | null;
  /** M03: project number / task title. */
  number?: string | null;
  title?: string | null;
};

/** Name shown in notifications: document number, client/supplier name, project number or task title. */
function recordDisplayName(record: RecordRow): string {
  return record.quoteNumber || record.invoiceNumber || record.companyName || record.fullName || record.number || record.title || "";
}

const TRANSITION_FAILURE_STATUS: Record<string, number> = {
  "workflow.invalidTransition": 409,
  "workflow.roleNotAllowed": 403,
  "workflow.commentRequired": 400,
};

/**
 * Moves a record to step `to` of its entity's active workflow:
 * record loaded within the company (404 otherwise) → canTransition (role / comment / edge) →
 * atomic $set workflowStep + $push workflowHistory conditioned on the current step (optimistic:
 * a concurrent move → 409 workflow.concurrentChange) → AuditLog → activity event.
 */
export async function transitionRecord(params: {
  companyId: IdLike;
  /** Tenant scope of the caller (legacy records are matched through it, lib/tenant.ts). */
  scope?: TenantScope;
  entity: WorkflowEntity;
  recordId: string;
  to: string;
  userId: string;
  role: string;
  hasEditPermission: boolean;
  comment?: string | null;
  ipAddress?: string | null;
}): Promise<Result<TransitionResult> & { workflow?: WorkflowRecord }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const model = recordModelFor(params.entity);
  if (!model || !isValidId(params.recordId)) return fail(404, "workflow.recordNotFound");

  const def = await getActiveWorkflow(companyId, params.entity);
  if (!def) return fail(409, "workflow.noActiveWorkflow");

  const scope = params.scope ?? (await loadTenantScope(companyId));
  const ownerField = OWNER_FIELD[params.entity];
  const recordId = oid(params.recordId);
  const record = await model
    .findOne(scopedFilter(scope, ownerField, { _id: recordId }))
    .select("_id workflowStep status fullName companyName quoteNumber invoiceNumber number title")
    .lean<RecordRow | null>();
  if (!record) return fail(404, "workflow.recordNotFound");

  const stored = record.workflowStep ?? null;
  const isProject = params.entity === "project";
  // A cancelled project is over: its steps no longer move.
  if (isProject && record.status === "cancelled") return fail(409, "projects.invalidTransition");
  const from = isProject ? projectStep(def, record) : effectiveStep(def, stored);
  const check = canTransition({
    def: isProject ? withFreeMoves(def) : def,
    from,
    to: params.to,
    role: params.role,
    hasEditPermission: params.hasEditPermission,
    comment: params.comment,
  });
  if (!check.ok) {
    return fail(TRANSITION_FAILURE_STATUS[check.code] ?? 400, check.code, check.code === "workflow.commentRequired" ? "comment" : undefined);
  }

  const entry: WorkflowHistoryEntry = {
    from,
    to: params.to,
    by: oid(params.userId),
    at: new Date(),
    comment: params.comment?.trim() || null,
  };
  // A project's status follows its step (one path on screen; planning, reminders and dashboards read the status).
  const status = isProject ? statusForStep(def, params.to) : null;
  const update = await model.updateOne(scopedFilter(scope, ownerField, { _id: record._id, workflowStep: stored }), {
    $set: { workflowStep: params.to, ...(status ? { status, completedAt: status === "completed" ? new Date() : null } : {}) },
    $push: { workflowHistory: entry },
  });
  if (update.modifiedCount !== 1) return fail(409, "workflow.concurrentChange");

  await recordAuditLog({
    entityType: auditEntityOf(params.entity),
    entityId: String(record._id),
    companyId: String(companyId),
    action: "workflow.transition",
    performedBy: params.userId,
    fieldName: "workflowStep",
    oldValue: from,
    newValue: params.to,
    ipAddress: params.ipAddress,
  });
  if (status && status !== record.status) {
    await recordAuditLog({
      entityType: "project",
      entityId: String(record._id),
      companyId: String(companyId),
      action: "status_changed",
      performedBy: params.userId,
      fieldName: "status",
      oldValue: record.status ?? null,
      newValue: status,
      ipAddress: params.ipAddress,
    });
  }
  if (isProject) {
    await invalidatePlanningCache(companyId);
    await invalidateConstructionDashboard(companyId);
  }
  emitActivityChanged({ userId: params.userId, type: "updated" });

  // M02/B8: automations of the entered step. Failures are logged and never undo the transition.
  try {
    await runAutomations({
      companyId,
      entity: params.entity,
      record: { _id: record._id, name: recordDisplayName(record) },
      def,
      toStep: params.to,
      actorId: params.userId,
    });
  } catch (error) {
    console.error("[workflow] automations failed", { companyId: String(companyId), recordId: String(record._id), error });
  }

  const after = await model
    .findOne(scopedFilter(scope, ownerField, { _id: record._id }))
    .select("_id workflowStep workflowHistory")
    .lean<{ _id: mongoose.Types.ObjectId; workflowStep: string; workflowHistory?: WorkflowHistoryEntry[] } | null>();

  return {
    success: true,
    workflow: def,
    data: {
      _id: record._id,
      entity: params.entity,
      workflowStep: after?.workflowStep ?? params.to,
      workflowHistory: after?.workflowHistory ?? [],
    },
  };
}

export type WorkflowHistoryView = {
  from: string | null;
  to: string;
  at: Date | null;
  comment: string | null;
  by: { _id: string; name: string } | null;
};

/**
 * M02/F6: a record's step history with the names of the users who moved it (history popover). The record
 * is loaded within the caller's company (null otherwise); names come only from users of the same company.
 */
export async function getRecordWorkflowHistory(params: {
  companyId: IdLike;
  scope?: TenantScope;
  entity: WorkflowEntity;
  recordId: string;
}): Promise<{ workflowStep: string | null; items: WorkflowHistoryView[] } | null> {
  await ConnectDb();
  const model = recordModelFor(params.entity);
  if (!model || !isValidId(params.recordId)) return null;
  const companyId = oid(params.companyId);
  const scope = params.scope ?? (await loadTenantScope(companyId));
  const record = await model
    .findOne(scopedFilter(scope, OWNER_FIELD[params.entity], { _id: oid(params.recordId) }))
    .select("_id workflowStep workflowHistory")
    .lean<{ _id: mongoose.Types.ObjectId; workflowStep?: string | null; workflowHistory?: WorkflowHistoryEntry[] } | null>();
  if (!record) return null;

  const history = record.workflowHistory ?? [];
  const userIds = [...new Set(history.map((entry) => (entry.by ? String(entry.by) : "")).filter(isValidId))];
  const users =
    userIds.length > 0
      ? await User.find({ _id: { $in: userIds.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: mongoose.Types.ObjectId; name?: string }>>()
      : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? ""]));

  return {
    workflowStep: record.workflowStep ?? null,
    items: history.map((entry) => {
      const byId = entry.by ? String(entry.by) : "";
      return {
        from: entry.from ?? null,
        to: entry.to,
        at: entry.at ? new Date(entry.at) : null,
        comment: entry.comment ?? null,
        by: names.has(byId) ? { _id: byId, name: names.get(byId) ?? "" } : null,
      };
    }),
  };
}
