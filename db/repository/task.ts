/**
 * M03/B2: tasks. Every function takes companyId first and filters by it (00-GROUND-RULES §3).
 * Visibility: tasks:manage, administrator, manager and read_only see every task; other roles (standard_user,
 * technician, secretary) see tasks assigned to them, created by them, or in a project they supervise or are
 * on the team of. Without tasks:manage, standard_user / technician only assign tasks to themselves.
 * Money: tasks carry none, but routes still pass responses through stripFinancials("task", …).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import Task from "@/db/models/Task";
import User from "@/db/models/User";
import { createActivityLog } from "@/db/repository/activity";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { projectVisibilityFilter } from "@/db/repository/project";
import { advanceProjectStep } from "@/db/repository/project-auto-step";
import { applyInitialWorkflowStep } from "@/db/repository/workflow";
import { emitActivityChanged } from "@/lib/activity-events";
import type { CustomFieldValues } from "@/lib/custom-fields/constants";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { projectWriteFailure } from "@/lib/projects/write-guard";
import {
  canAssignTaskTo,
  canEditComment,
  completedAtAfter,
  DELETED_COMMENT_BODY,
  OPEN_TASK_STATUSES,
  seesAllTasks,
  TASK_COMMENT_LIMIT,
  type TaskPriority,
  type TaskRelatedType,
  type TaskStatus,
} from "@/lib/tasks/constants";
import { dayBounds } from "@/lib/tasks/dates";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { WorkflowTaskRequest } from "@/lib/workflows/automations";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { CreateTaskInput, TaskListQuery, UpdateTaskInput } from "@/validators/task.schema";

type IdLike = string | mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type TaskResult<T> = { success: true; data: T } | Failure;

export type TaskAccess = {
  userId: string;
  role: string;
  /** tasks:manage (role matrix): sees every task and may assign/delegate any task. */
  canManage: boolean;
};

type ObjectIdT = mongoose.Types.ObjectId;

export type TaskComment = { _id: ObjectIdT; authorId: ObjectIdT; body: string; createdAt: Date; editedAt?: Date | null; deletedAt?: Date | null };
export type TaskDelegation = { fromUserId?: ObjectIdT | null; toUserId: ObjectIdT; byUserId?: ObjectIdT | null; at: Date; note?: string | null };

export type TaskRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId?: ObjectIdT | null;
  relatedType?: TaskRelatedType | null;
  relatedId?: ObjectIdT | null;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId?: ObjectIdT | null;
  delegation?: TaskDelegation[];
  dueDate?: Date | null;
  startDate?: Date | null;
  completedAt?: Date | null;
  comments?: TaskComment[];
  checklist?: Array<{ _id?: ObjectIdT; label: string; done: boolean }>;
  workflowStep?: string | null;
  workflowHistory?: unknown[];
  customFields?: CustomFieldValues;
  source?: "manual" | "workflow";
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Person = { _id: string; name: string };
export type TaskView = Omit<TaskRow, "deletedAt"> & {
  assignee: Person | null;
  creator: Person | null;
  project: { _id: string; number: string; name: string } | null;
  overdue: boolean;
};
export type TaskDetail = TaskView & {
  related: { type: TaskRelatedType; _id: string; label: string } | null;
  /** Names of every user referenced by comments and delegations. */
  users: Record<string, string>;
  /**
   * Garage report 18 Dec 2026 (RG7): every recorded change of the task (status, title, dates, assignee, checklist…),
   * newest first, from the audit log. Checklist values are summarised ("2/3").
   */
  history: Array<{ at: string; by: string | null; action: string; field: string | null; from: string | null; to: string | null }>;
};

const fail = (status: number, key: string, field?: string): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
});

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

const OPEN = [...OPEN_TASK_STATUSES] as string[];

// ── visibility ───────────────────────────────────────────────────────────────

/** null = every task of the company; otherwise the conditions limiting the caller to "their" tasks. */
export async function taskVisibilityFilter(companyId: IdLike, access: TaskAccess): Promise<Record<string, unknown> | null> {
  if (seesAllTasks(access.role, access.canManage)) return null;
  if (!isValidId(access.userId)) return { _id: { $exists: false } };
  const me = oid(access.userId);
  const projectIds = await Project.distinct("_id", {
    companyId: oid(companyId),
    deletedAt: null,
    $or: [{ supervisorId: me }, { teamUserIds: me }],
  });
  const or: Record<string, unknown>[] = [{ assigneeId: me }, { createdBy: me }];
  if (projectIds.length > 0) or.push({ projectId: { $in: projectIds } });
  return { $or: or };
}

async function visibleTaskFilter(companyId: IdLike, access: TaskAccess, extra: Record<string, unknown> = {}) {
  const filter: Record<string, unknown> = { companyId: oid(companyId), deletedAt: null, ...extra };
  const visibility = await taskVisibilityFilter(companyId, access);
  if (visibility) filter.$and = [...((filter.$and as unknown[]) ?? []), visibility];
  return filter;
}

export async function findVisibleTask(params: { companyId: IdLike; access: TaskAccess; id: string }): Promise<TaskRow | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  return Task.findOne(await visibleTaskFilter(params.companyId, params.access, { _id: oid(params.id) })).lean<TaskRow | null>();
}

// ── references ───────────────────────────────────────────────────────────────

/** Active (not suspended, not revoked) member of the company. */
async function isActiveCompanyUser(companyId: ObjectIdT, userId: string): Promise<boolean> {
  if (!isValidId(userId)) return false;
  return Boolean(
    await User.exists({
      _id: oid(userId),
      companyId,
      account_status: { $ne: "suspended" },
      accessRevokedAt: null,
      invitationStatus: { $ne: "revoked" },
    })
  );
}

/**
 * M03/F3 (D55): people a task can be assigned or delegated to: active, non-revoked members of the company
 * (external accountants excluded), names only, sorted by name. Same filter as isActiveCompanyUser.
 */
export async function listTaskAssignees(companyId: IdLike): Promise<Array<{ _id: string; name: string }>> {
  const rows = await User.find({
    companyId: oid(companyId),
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
    role: { $ne: "external_accountant" },
  })
    .select("_id name")
    .sort({ name: 1 })
    .limit(500)
    .lean<Array<{ _id: ObjectIdT; name?: string | null }>>();
  return rows.map((row) => ({ _id: String(row._id), name: row.name ?? "" }));
}

/** A non-deleted project of the company, visible to the caller under the project rules (M03-D7). */
async function isUsableProject(companyId: ObjectIdT, access: TaskAccess, projectId: string): Promise<boolean> {
  if (!isValidId(projectId)) return false;
  const filter: Record<string, unknown> = { _id: oid(projectId), companyId, deletedAt: null };
  const visibility = projectVisibilityFilter({ userId: access.userId, role: access.role, canManage: access.canManage });
  if (visibility) filter.$and = [visibility];
  return Boolean(await Project.exists(filter));
}

type LabelRow = Record<string, unknown> & { _id: ObjectIdT };

/** Loads a related record of the company (legacy models through scopedFilter) with the fields used as its label. */
async function loadRelated(scope: TenantScope, type: TaskRelatedType, id: string): Promise<LabelRow | null> {
  if (!isValidId(id)) return null;
  const _id = oid(id);
  const companyId = scope.companyId;
  switch (type) {
    case "client":
      return Client.findOne(scopedFilter(scope, "user", { _id })).select("_id fullName companyName").lean<LabelRow | null>();
    case "supplier":
      return Supplier.findOne(scopedFilter(scope, "user", { _id })).select("_id fullName companyName").lean<LabelRow | null>();
    case "quote":
      return Quote.findOne(scopedFilter(scope, "user", { _id })).select("_id quoteNumber").lean<LabelRow | null>();
    case "invoice":
      return Invoice.findOne(scopedFilter(scope, "userId", { _id })).select("_id invoiceNumber").lean<LabelRow | null>();
    case "project":
      return Project.findOne({ _id, companyId, deletedAt: null }).select("_id number name").lean<LabelRow | null>();
    case "expense":
      return Expense.findOne({ _id, companyId, deletedAt: null }).select("_id supplierRef notes").lean<LabelRow | null>();
    case "task":
      return Task.findOne({ _id, companyId, deletedAt: null }).select("_id title").lean<LabelRow | null>();
  }
}

function relatedLabel(type: TaskRelatedType, row: LabelRow): string {
  const text = (key: string) => (typeof row[key] === "string" ? (row[key] as string) : "");
  switch (type) {
    case "client":
    case "supplier":
      return text("companyName") || text("fullName");
    case "quote":
      return text("quoteNumber");
    case "invoice":
      return text("invoiceNumber");
    case "project":
      return [text("number"), text("name")].filter(Boolean).join(" · ");
    case "expense":
      return text("supplierRef") || text("notes");
    case "task":
      return text("title");
  }
}

/** Validates assignee / project / related record of a create or update (400 tasks.invalidReference, 403 tasks.assignNotAllowed). */
async function validateReferences(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  access: TaskAccess;
  assigneeId?: string | null;
  projectId?: string | null;
  relatedType?: TaskRelatedType | null;
  relatedId?: string | null;
}): Promise<Failure | null> {
  if (params.assigneeId !== undefined) {
    const assigneeId = params.assigneeId ?? null;
    if (!canAssignTaskTo({ role: params.access.role, canManage: params.access.canManage, userId: params.access.userId, assigneeId })) {
      return fail(403, "tasks.assignNotAllowed", "assigneeId");
    }
    if (assigneeId && !(await isActiveCompanyUser(params.companyId, assigneeId))) return fail(400, "tasks.invalidReference", "assigneeId");
  }
  if (params.projectId && !(await isUsableProject(params.companyId, params.access, params.projectId))) {
    return fail(400, "tasks.invalidReference", "projectId");
  }
  if (params.relatedType && params.relatedId && !(await loadRelated(params.scope, params.relatedType, params.relatedId))) {
    return fail(400, "tasks.invalidReference", "relatedId");
  }
  return null;
}

// ── views ────────────────────────────────────────────────────────────────────

async function userNames(companyId: ObjectIdT, ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String).filter(isValidId))];
  if (unique.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: unique.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name ?? ""]));
}

async function enrich(companyId: ObjectIdT, rows: TaskRow[], now: Date): Promise<TaskView[]> {
  if (rows.length === 0) return [];
  const { start } = dayBounds(now);
  const projectIds = [...new Set(rows.map((row) => row.projectId).filter(Boolean).map(String))];
  const [names, projects] = await Promise.all([
    userNames(companyId, rows.flatMap((row) => [row.assigneeId, row.createdBy])),
    projectIds.length
      ? Project.find({ _id: { $in: projectIds.map(oid) }, companyId }).select("_id number name").lean<Array<{ _id: ObjectIdT; number: string; name: string }>>()
      : Promise.resolve([] as Array<{ _id: ObjectIdT; number: string; name: string }>),
  ]);
  const projectById = new Map(projects.map((row) => [String(row._id), { _id: String(row._id), number: row.number, name: row.name }]));
  const person = (id: unknown): Person | null => (id && names.has(String(id)) ? { _id: String(id), name: names.get(String(id)) as string } : null);
  return rows.map((row) => {
    const { deletedAt: _deleted, ...rest } = row;
    void _deleted;
    return {
      ...rest,
      assignee: person(row.assigneeId),
      creator: person(row.createdBy),
      project: row.projectId ? projectById.get(String(row.projectId)) ?? null : null,
      overdue: isOverdue(row, start),
    };
  });
}

function isOverdue(row: Pick<TaskRow, "status" | "dueDate">, todayStart: Date): boolean {
  return OPEN.includes(row.status) && Boolean(row.dueDate) && new Date(row.dueDate as Date).getTime() < todayStart.getTime();
}

async function detail(companyId: ObjectIdT, scope: TenantScope, row: TaskRow, now: Date): Promise<TaskDetail> {
  const [view] = await enrich(companyId, [row], now);
  const ids = [
    ...(row.comments ?? []).map((comment) => comment.authorId),
    ...(row.delegation ?? []).flatMap((entry) => [entry.fromUserId, entry.toUserId, entry.byUserId]),
  ];
  const [names, relatedRow, logs] = await Promise.all([
    userNames(companyId, ids),
    row.relatedType && row.relatedId ? loadRelated(scope, row.relatedType, String(row.relatedId)) : Promise.resolve(null),
    AuditLog.find({ companyId: String(companyId), entityType: "task", entityId: String(row._id), action: { $ne: "created" } })
      .sort({ performedAt: -1 })
      .limit(50)
      .populate("performedBy", "name")
      .lean<Array<{ performedAt?: Date; performedBy?: { name?: string } | null; action: string; fieldName?: string | null; oldValue?: unknown; newValue?: unknown }>>(),
  ]);
  return {
    ...view,
    related:
      row.relatedType && row.relatedId
        ? { type: row.relatedType, _id: String(row.relatedId), label: relatedRow ? relatedLabel(row.relatedType, relatedRow) : "" }
        : null,
    users: Object.fromEntries(names),
    history: logs.map((log) => ({
      at: (log.performedAt ?? new Date(0)).toISOString(),
      by: log.performedBy?.name ?? null,
      action: log.action,
      field: log.fieldName ?? null,
      from: historyValue(log.oldValue),
      to: historyValue(log.newValue),
    })),
  };
}

/** A logged value as short text: dates as ISO, a checklist as "done/total", objects left out. */
function historyValue(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  // Field diffs store objects as JSON (lib/audit.ts normalizeValue).
  if (typeof value === "string" && /^[[{]/.test(value)) {
    try {
      return historyValue(JSON.parse(value));
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) {
    const items = value as Array<{ done?: boolean }>;
    return `${items.filter((item) => item?.done).length}/${items.length}`;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") return null;
  return String(value).slice(0, 200);
}

// ── notifications ────────────────────────────────────────────────────────────

type TaskNotificationType = "task_assigned" | "task_delegated" | "task_comment" | "task_due_soon" | "task_overdue";

const NOTIFICATION_TITLE_KEY: Record<TaskNotificationType, string> = {
  task_assigned: "tasks.notification.assignedTitle",
  task_delegated: "tasks.notification.delegatedTitle",
  task_comment: "tasks.notification.commentTitle",
  task_due_soon: "tasks.notification.dueSoonTitle",
  task_overdue: "tasks.notification.overdueTitle",
};

/** Bell entry (ActivityLog, entityType task) + Notification for each active recipient except the actor. */
export async function notifyTaskUsers(params: {
  companyId: ObjectIdT;
  task: Pick<TaskRow, "_id" | "title">;
  type: TaskNotificationType;
  userIds: unknown[];
  actorId: string;
}) {
  const targets = [...new Set(params.userIds.filter(Boolean).map(String))].filter((id) => id !== params.actorId && isValidId(id));
  if (targets.length === 0) return;
  const recipients = await User.find({
    _id: { $in: targets.map(oid) },
    companyId: params.companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
  })
    .select("_id locale")
    .lean<Array<{ _id: ObjectIdT; locale?: string | null }>>();
  for (const recipient of recipients) {
    const locale = recipient.locale === "en" ? "en" : "fr";
    try {
      await createActivityLog(
        String(recipient._id),
        { action: params.type, entityType: "task", entityName: params.task.title, entityId: String(params.task._id), metadata: { taskId: String(params.task._id) } },
        String(params.companyId)
      );
      await Notification.create({
        companyId: params.companyId,
        userId: recipient._id,
        type: params.type,
        title: translate(locale, NOTIFICATION_TITLE_KEY[params.type], { title: params.task.title }),
        message: params.task.title,
      });
    } catch (error) {
      console.error("[tasks] notification failed", { taskId: String(params.task._id), type: params.type, error });
    }
  }
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

export async function createTask(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  input: CreateTaskInput;
  customFields: CustomFieldValues;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  // Client report 18 Dec 2026 I4: no new task on a cancelled or closed project.
  const readOnly = await projectWriteFailure(companyId, input.projectId, "write", "projectId");
  if (readOnly) return readOnly;
  const relatedType = input.relatedType && input.relatedId ? input.relatedType : null;
  const relatedId = relatedType ? (input.relatedId as string) : null;
  const refError = await validateReferences({
    companyId,
    scope: params.scope,
    access: params.access,
    assigneeId: input.assigneeId ?? null,
    projectId: input.projectId ?? null,
    relatedType,
    relatedId,
  });
  if (refError) return refError;

  const actor = oid(params.access.userId);
  const base = {
    companyId,
    projectId: input.projectId ? oid(input.projectId) : null,
    relatedType,
    relatedId: relatedId ? oid(relatedId) : null,
    title: input.title,
    description: input.description ?? null,
    status: "todo" as const,
    priority: input.priority ?? "normal",
    assigneeId: input.assigneeId ? oid(input.assigneeId) : null,
    dueDate: input.dueDate ?? null,
    startDate: input.startDate ?? null,
    checklist: (input.checklist ?? []).map((item) => ({ label: item.label, done: Boolean(item.done) })),
    customFields: params.customFields,
    source: "manual" as const,
    createdBy: actor,
    updatedBy: actor,
  };
  const payload = await applyInitialWorkflowStep({ companyId, entity: "task", userId: params.access.userId, payload: base });
  const created = (await Task.create(payload)).toObject() as TaskRow;

  await recordAuditLog({
    entityType: "task",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.access.userId,
    newValue: { title: created.title, assigneeId: created.assigneeId ? String(created.assigneeId) : null, projectId: created.projectId ? String(created.projectId) : null },
    ipAddress: params.ipAddress,
  });
  if (created.assigneeId) {
    await notifyTaskUsers({ companyId, task: created, type: "task_assigned", userIds: [created.assigneeId], actorId: params.access.userId });
  }
  emitActivityChanged({ userId: params.access.userId, type: "created" });
  return { success: true, data: await detail(companyId, params.scope, created, params.now ?? new Date()) };
}

/**
 * M02 create_task automation (registered through lib/tasks/register-workflow-task-creator.ts, M03-D2).
 * relatedType = the workflow entity, relatedId = the record; a project record also becomes the task's project.
 * The title uses the assignee's locale (else the actor's, else French), falling back to the other language and
 * then to the record name (M03-D13).
 */
export async function createTaskFromWorkflow(request: WorkflowTaskRequest): Promise<{ taskId: string }> {
  await ConnectDb();
  const people = await User.find({ _id: { $in: [request.assigneeId, request.createdBy].filter(Boolean) }, companyId: request.companyId })
    .select("_id locale")
    .lean<Array<{ _id: ObjectIdT; locale?: string | null }>>();
  const localeOf = (id: ObjectIdT | null) => people.find((row) => id && String(row._id) === String(id))?.locale;
  const preferred = localeOf(request.assigneeId) ?? localeOf(request.createdBy);
  const locale: "en" | "fr" = preferred === "en" ? "en" : "fr";
  const other: "en" | "fr" = locale === "en" ? "fr" : "en";
  const title = (request.title[locale] || request.title[other] || request.recordName || "-").slice(0, 200);

  const base = {
    companyId: request.companyId,
    projectId: request.entity === "project" ? request.recordId : null,
    relatedType: request.entity as TaskRelatedType,
    relatedId: request.recordId,
    title,
    description: null,
    status: "todo" as const,
    priority: "normal" as const,
    assigneeId: request.assigneeId,
    dueDate: request.dueDate,
    startDate: null,
    checklist: [],
    customFields: {},
    source: "workflow" as const,
    createdBy: request.createdBy,
    updatedBy: request.createdBy,
  };
  const payload = await applyInitialWorkflowStep({ companyId: request.companyId, entity: "task", userId: request.createdBy, payload: base });
  const created = (await Task.create(payload)).toObject() as TaskRow;
  await recordAuditLog({
    entityType: "task",
    entityId: String(created._id),
    companyId: String(request.companyId),
    action: "created",
    performedBy: String(request.createdBy),
    newValue: { title, source: "workflow", relatedType: request.entity, relatedId: String(request.recordId) },
    source: "system",
  });
  if (created.assigneeId) {
    await notifyTaskUsers({ companyId: request.companyId, task: created, type: "task_assigned", userIds: [created.assigneeId], actorId: String(request.createdBy) });
  }
  return { taskId: String(created._id) };
}

export async function listTasks(params: {
  companyId: IdLike;
  access: TaskAccess;
  query: TaskListQuery;
  /** M02 cf.* / workflowStep conditions (customFieldListConditions). */
  customFilters?: Record<string, unknown>[];
  now?: Date;
}): Promise<{ items: TaskView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  const now = params.now ?? new Date();
  const and: Record<string, unknown>[] = [...(params.customFilters ?? [])];
  const extra: Record<string, unknown> = {};

  if (query.assigneeId === "me") extra.assigneeId = oid(params.access.userId);
  else if (query.assigneeId === "none") extra.assigneeId = null;
  else if (query.assigneeId) extra.assigneeId = oid(query.assigneeId);

  let statuses: string[] | null = query.status?.length ? [...query.status] : null;
  if (query.overdue) {
    statuses = (statuses ?? OPEN).filter((status) => OPEN.includes(status));
    and.push({ dueDate: { $lt: dayBounds(now).start } });
  }
  if (statuses) extra.status = { $in: statuses };
  if (query.priority?.length) extra.priority = { $in: query.priority };
  if (query.projectId) extra.projectId = oid(query.projectId);
  if (query.relatedType && query.relatedId) {
    extra.relatedType = query.relatedType;
    extra.relatedId = oid(query.relatedId);
  }
  if (query.dueBefore) and.push({ dueDate: { $lte: query.dueBefore } });
  if (query.dueAfter) and.push({ dueDate: { $gte: query.dueAfter } });
  if (query.search) and.push({ title: new RegExp(escapeRegex(query.search), "i") });
  if (and.length) extra.$and = and;

  const filter = await visibleTaskFilter(companyId, params.access, extra);
  const direction = query.sortOrder === "asc" ? 1 : -1;
  const sort: Record<string, 1 | -1> = { [query.sortBy]: direction, _id: direction };
  const [rows, total] = await Promise.all([
    Task.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .select("-comments -workflowHistory -delegation -description")
      .lean<TaskRow[]>(),
    Task.countDocuments(filter),
  ]);
  return { items: await enrich(companyId, rows, now), pagination: buildPagination(query.page, query.limit, total) };
}

export async function getTask(params: { companyId: IdLike; scope: TenantScope; access: TaskAccess; id: string; now?: Date }): Promise<TaskDetail | null> {
  const row = await findVisibleTask(params);
  if (!row) return null;
  return detail(oid(params.companyId), params.scope, row, params.now ?? new Date());
}

/** Fields compared for the audit diff (ids as strings so ObjectId instances compare by value). */
function auditable(row: TaskRow): Record<string, unknown> {
  const date = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);
  return {
    title: row.title,
    description: row.description ?? null,
    priority: row.priority,
    assigneeId: row.assigneeId ? String(row.assigneeId) : null,
    projectId: row.projectId ? String(row.projectId) : null,
    relatedType: row.relatedType ?? null,
    relatedId: row.relatedId ? String(row.relatedId) : null,
    dueDate: date(row.dueDate),
    startDate: date(row.startDate),
    checklist: (row.checklist ?? []).map((item) => ({ label: item.label, done: item.done })),
    customFields: row.customFields ?? {},
  };
}

export async function updateTask(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  id: string;
  input: UpdateTaskInput;
  customFields?: CustomFieldValues;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  const input = params.input;
  // Client report 18 Dec 2026 I4: a task of a cancelled or closed project is frozen, and none can be moved onto one.
  const readOnly = (await projectWriteFailure(companyId, existing.projectId)) ?? (input.projectId ? await projectWriteFailure(companyId, input.projectId, "write", "projectId") : null);
  if (readOnly) return readOnly;

  const assigneeChanges = input.assigneeId !== undefined && (input.assigneeId ?? null) !== (existing.assigneeId ? String(existing.assigneeId) : null);
  const projectChanges = input.projectId !== undefined && (input.projectId ?? null) !== (existing.projectId ? String(existing.projectId) : null);
  const clearRelated = input.relatedType === null || input.relatedId === null;
  const setRelated = !clearRelated && input.relatedType && input.relatedId ? { type: input.relatedType, id: input.relatedId } : null;

  const refError = await validateReferences({
    companyId,
    scope: params.scope,
    access: params.access,
    assigneeId: assigneeChanges ? input.assigneeId ?? null : undefined,
    projectId: projectChanges ? input.projectId ?? null : undefined,
    relatedType: setRelated?.type,
    relatedId: setRelated?.id,
  });
  if (refError) return refError;

  const set: Record<string, unknown> = { updatedBy: oid(params.access.userId) };
  if (input.title !== undefined) set.title = input.title;
  if (input.description !== undefined) set.description = input.description ?? null;
  if (input.priority !== undefined) set.priority = input.priority;
  if (assigneeChanges) set.assigneeId = input.assigneeId ? oid(input.assigneeId) : null;
  if (projectChanges) set.projectId = input.projectId ? oid(input.projectId) : null;
  if (clearRelated) {
    set.relatedType = null;
    set.relatedId = null;
  } else if (setRelated) {
    set.relatedType = setRelated.type;
    set.relatedId = oid(setRelated.id);
  }
  if (input.dueDate !== undefined) {
    set.dueDate = input.dueDate ?? null;
    // A new due date re-arms the "due soon" reminder (M03/B3).
    if ((input.dueDate?.getTime() ?? null) !== (existing.dueDate ? new Date(existing.dueDate).getTime() : null)) set.dueSoonNotifiedAt = null;
  }
  if (input.startDate !== undefined) set.startDate = input.startDate ?? null;
  if (input.checklist !== undefined) set.checklist = input.checklist.map((item) => ({ label: item.label, done: Boolean(item.done) }));
  if (params.customFields !== undefined) set.customFields = params.customFields;

  const start = ("startDate" in set ? set.startDate : existing.startDate) as Date | null | undefined;
  const due = ("dueDate" in set ? set.dueDate : existing.dueDate) as Date | null | undefined;
  if (start && due && new Date(start).getTime() > new Date(due).getTime()) return fail(400, "tasks.validation.dueBeforeStart", "dueDate");

  const updated = await Task.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after" }).lean<TaskRow | null>();
  if (!updated) return fail(404, "tasks.notFound");

  await recordEntityFieldDiff({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.access.userId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  if (assigneeChanges && updated.assigneeId) {
    await notifyTaskUsers({ companyId, task: updated, type: "task_assigned", userIds: [updated.assigneeId], actorId: params.access.userId });
  }
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: await detail(companyId, params.scope, updated, params.now ?? new Date()) };
}

export async function setTaskStatus(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  id: string;
  to: TaskStatus;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  if (existing.status === params.to) return fail(409, "tasks.sameStatus", "to");
  // Client report 18 Dec 2026 I4: on a cancelled / closed project a task can only be cancelled (clearing the to-do
  // lists of its people), never worked on.
  if (params.to !== "cancelled") {
    const readOnly = await projectWriteFailure(companyId, existing.projectId);
    if (readOnly) return readOnly;
  }
  const now = params.now ?? new Date();

  // Optimistic: only moves when nobody changed the status in between.
  const updated = await Task.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, status: existing.status },
    { $set: { status: params.to, completedAt: completedAtAfter(existing.status, params.to, existing.completedAt ?? null, now), updatedBy: oid(params.access.userId) } },
    { returnDocument: "after" }
  ).lean<TaskRow | null>();
  if (!updated) return fail(409, "tasks.concurrentChange");

  await recordAuditLog({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "status_changed",
    performedBy: params.access.userId,
    fieldName: "status",
    oldValue: existing.status,
    newValue: params.to,
    ipAddress: params.ipAddress,
  });
  // Garage report 18 Dec 2026 (RG4): work started or finished on a task moves its project / repair order out of
  // « Planifié » (forward only, never a finished, on-hold or cancelled one; never fails the status change).
  if (existing.projectId && (params.to === "in_progress" || params.to === "done")) {
    await advanceProjectStep({ companyId, projectId: existing.projectId, target: "task_progress", userId: params.access.userId });
  }
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: await detail(companyId, params.scope, updated, now) };
}

/** Only the current assignee or tasks:manage may delegate; the new assignee must be an active member (M03 §5 B2.2). */
export async function delegateTask(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  id: string;
  toUserId: string;
  note?: string | null;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  {
    const readOnly = await projectWriteFailure(companyId, existing.projectId); // client report 18 Dec 2026 I4
    if (readOnly) return readOnly;
  }
  const currentAssignee = existing.assigneeId ? String(existing.assigneeId) : null;
  if (!params.access.canManage && currentAssignee !== params.access.userId) return fail(403, "tasks.delegateNotAllowed");
  if (params.toUserId === currentAssignee) return fail(400, "tasks.delegateSameUser", "toUserId");
  if (!(await isActiveCompanyUser(companyId, params.toUserId))) return fail(400, "tasks.invalidReference", "toUserId");

  const now = params.now ?? new Date();
  const entry = {
    fromUserId: existing.assigneeId ?? null,
    toUserId: oid(params.toUserId),
    byUserId: oid(params.access.userId),
    at: now,
    note: params.note ?? null,
  };
  const updated = await Task.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, assigneeId: existing.assigneeId ?? null },
    { $set: { assigneeId: entry.toUserId, updatedBy: entry.byUserId }, $push: { delegation: entry } },
    { returnDocument: "after" }
  ).lean<TaskRow | null>();
  if (!updated) return fail(409, "tasks.concurrentChange");

  await recordAuditLog({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "delegated",
    performedBy: params.access.userId,
    fieldName: "assigneeId",
    oldValue: currentAssignee,
    newValue: { toUserId: params.toUserId, note: params.note ?? null },
    ipAddress: params.ipAddress,
  });
  await notifyTaskUsers({ companyId, task: updated, type: "task_delegated", userIds: [params.toUserId], actorId: params.access.userId });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  // The delegator may no longer see the task (assignee changed): answer with what they are allowed to see.
  return { success: true, data: await detail(companyId, params.scope, updated, now) };
}

// ── comments ─────────────────────────────────────────────────────────────────

export async function addTaskComment(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  id: string;
  body: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  {
    const readOnly = await projectWriteFailure(companyId, existing.projectId); // client report 18 Dec 2026 I4
    if (readOnly) return readOnly;
  }
  const now = params.now ?? new Date();
  const comment = { _id: new mongoose.Types.ObjectId(), authorId: oid(params.access.userId), body: params.body, createdAt: now, editedAt: null, deletedAt: null };
  // The size guard is part of the filter so concurrent comments never exceed the limit.
  const updated = await Task.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, [`comments.${TASK_COMMENT_LIMIT - 1}`]: { $exists: false } },
    { $push: { comments: comment } },
    { returnDocument: "after" }
  ).lean<TaskRow | null>();
  if (!updated) return fail(409, "tasks.commentLimit");

  await recordAuditLog({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "commented",
    performedBy: params.access.userId,
    newValue: { commentId: String(comment._id) },
    ipAddress: params.ipAddress,
  });
  await notifyTaskUsers({ companyId, task: updated, type: "task_comment", userIds: [updated.assigneeId, updated.createdBy], actorId: params.access.userId });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: await detail(companyId, params.scope, updated, now) };
}

export async function editTaskComment(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  id: string;
  commentId: string;
  body: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  {
    const readOnly = await projectWriteFailure(companyId, existing.projectId); // client report 18 Dec 2026 I4
    if (readOnly) return readOnly;
  }
  const comment = (existing.comments ?? []).find((entry) => String(entry._id) === params.commentId);
  if (!comment) return fail(404, "tasks.commentNotFound");
  const now = params.now ?? new Date();
  const check = canEditComment({ authorId: String(comment.authorId), userId: params.access.userId, createdAt: comment.createdAt, deletedAt: comment.deletedAt ?? null, now });
  if (!check.ok) return check.reason === "notAuthor" ? fail(403, "tasks.commentNotAuthor") : fail(409, check.reason === "expired" ? "tasks.commentEditExpired" : "tasks.commentDeleted");

  const updated = await Task.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, comments: { $elemMatch: { _id: comment._id, deletedAt: null } } },
    { $set: { "comments.$.body": params.body, "comments.$.editedAt": now } },
    { returnDocument: "after" }
  ).lean<TaskRow | null>();
  if (!updated) return fail(409, "tasks.concurrentChange");
  await recordAuditLog({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "updated",
    performedBy: params.access.userId,
    fieldName: "comment",
    oldValue: { commentId: params.commentId, body: comment.body },
    newValue: { commentId: params.commentId, body: params.body },
    ipAddress: params.ipAddress,
  });
  return { success: true, data: await detail(companyId, params.scope, updated, now) };
}

/** Author or tasks:manage; soft: the body becomes "[deleted]" (kept for the thread order and the audit). */
export async function deleteTaskComment(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: TaskAccess;
  id: string;
  commentId: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TaskResult<TaskDetail>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  {
    const readOnly = await projectWriteFailure(companyId, existing.projectId); // client report 18 Dec 2026 I4
    if (readOnly) return readOnly;
  }
  const comment = (existing.comments ?? []).find((entry) => String(entry._id) === params.commentId);
  if (!comment) return fail(404, "tasks.commentNotFound");
  if (comment.deletedAt) return fail(409, "tasks.commentDeleted");
  if (!params.access.canManage && String(comment.authorId) !== params.access.userId) return fail(403, "tasks.commentNotAuthor");
  const now = params.now ?? new Date();

  const updated = await Task.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, comments: { $elemMatch: { _id: comment._id, deletedAt: null } } },
    { $set: { "comments.$.body": DELETED_COMMENT_BODY, "comments.$.deletedAt": now } },
    { returnDocument: "after" }
  ).lean<TaskRow | null>();
  if (!updated) return fail(409, "tasks.concurrentChange");
  await recordAuditLog({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    fieldName: "comment",
    oldValue: { commentId: params.commentId, body: comment.body },
    ipAddress: params.ipAddress,
  });
  return { success: true, data: await detail(companyId, params.scope, updated, now) };
}

export async function softDeleteTask(params: { companyId: IdLike; access: TaskAccess; id: string; ipAddress?: string | null }): Promise<TaskResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleTask(params);
  if (!existing) return fail(404, "tasks.notFound");
  {
    const readOnly = await projectWriteFailure(companyId, existing.projectId); // client report 18 Dec 2026 I4
    if (readOnly) return readOnly;
  }
  const result = await Task.updateOne({ _id: existing._id, companyId, deletedAt: null }, { $set: { deletedAt: new Date(), updatedBy: oid(params.access.userId) } });
  if (result.modifiedCount !== 1) return fail(404, "tasks.notFound");
  await recordAuditLog({
    entityType: "task",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    oldValue: { title: existing.title, status: existing.status },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id) } };
}

// ── supervision & counts ─────────────────────────────────────────────────────

export type SupervisionUserRow = {
  userId: string;
  name: string;
  open: number;
  inProgress: number;
  blocked: number;
  overdue: number;
  dueToday: number;
  doneInPeriod: number;
};
export type TaskSupervision = {
  period: { from: string; to: string };
  /** Luxembourg calendar day used for overdue / due today. */
  today: { start: string; end: string };
  users: SupervisionUserRow[];
  unassignedOpen: number;
  overdue: TaskView[];
};

/**
 * Per-assignee workload (tasks:manage only, checked by the route). One aggregation starting with
 * $match { companyId, deletedAt: null }. open = todo + in_progress + blocked. Overdue / due today use
 * Europe/Luxembourg day boundaries. Global overdue list: top 50 by due date.
 */
export async function getTaskSupervision(params: { companyId: IdLike; from?: Date; to?: Date; now?: Date }): Promise<TaskSupervision> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const now = params.now ?? new Date();
  const { start, end } = dayBounds(now);
  const to = params.to ?? now;
  const from = params.from ?? new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  const isOpen = { $in: ["$status", OPEN] };
  const hasDue = { $eq: [{ $type: "$dueDate" }, "date"] };
  const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });

  const [facets] = await Task.aggregate<{
    perUser: Array<{ _id: ObjectIdT } & Omit<SupervisionUserRow, "userId" | "name">>;
    overdue: Array<{ _id: ObjectIdT }>;
    unassigned: Array<{ n: number }>;
  }>([
    { $match: { companyId, deletedAt: null } },
    {
      $facet: {
        perUser: [
          { $match: { assigneeId: { $ne: null }, $or: [{ status: { $in: OPEN } }, { status: "done", completedAt: { $gte: from, $lte: to } }] } },
          {
            $group: {
              _id: "$assigneeId",
              open: count(isOpen),
              inProgress: count({ $eq: ["$status", "in_progress"] }),
              blocked: count({ $eq: ["$status", "blocked"] }),
              overdue: count({ $and: [isOpen, hasDue, { $lt: ["$dueDate", start] }] }),
              dueToday: count({ $and: [isOpen, hasDue, { $gte: ["$dueDate", start] }, { $lt: ["$dueDate", end] }] }),
              doneInPeriod: count({ $and: [{ $eq: ["$status", "done"] }, { $gte: ["$completedAt", from] }, { $lte: ["$completedAt", to] }] }),
            },
          },
        ],
        overdue: [
          { $match: { status: { $in: OPEN }, dueDate: { $lt: start } } },
          { $sort: { dueDate: 1, _id: 1 } },
          { $limit: 50 },
          { $project: { comments: 0, workflowHistory: 0, delegation: 0, description: 0 } },
        ],
        unassigned: [{ $match: { assigneeId: null, status: { $in: OPEN } } }, { $count: "n" }],
      },
    },
  ]);

  const names = await userNames(companyId, facets.perUser.map((row) => row._id));
  const users = facets.perUser
    .map(({ _id, ...counts }) => ({ userId: String(_id), name: names.get(String(_id)) ?? "", ...counts }))
    .sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name));

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    today: { start: start.toISOString(), end: end.toISOString() },
    users,
    unassignedOpen: facets.unassigned[0]?.n ?? 0,
    overdue: await enrich(companyId, facets.overdue as unknown as TaskRow[], now),
  };
}

/** Live (not cancelled) tasks of a project (project summary counter, garage report 18 Dec 2026 RG4). */
export async function countProjectTasks(companyId: ObjectIdT, projectId: ObjectIdT): Promise<number> {
  return Task.countDocuments({ companyId, projectId, deletedAt: null, status: { $ne: "cancelled" } });
}

/** Open tasks of a project (project summary counter, registered in lib/business-center/summary-counts.ts). */
export async function countOpenProjectTasks(companyId: ObjectIdT, projectId: ObjectIdT): Promise<number> {
  return Task.countDocuments({ companyId, projectId, deletedAt: null, status: { $in: OPEN } });
}

/**
 * M03/B7: the caller's open tasks due today or overdue (Europe/Luxembourg day), oldest due date first.
 * Tasks assigned to the caller are always visible to them (D16), so no extra visibility filter is needed.
 */
export async function listMyDueTasks(params: { companyId: IdLike; userId: string; limit?: number; now?: Date }): Promise<{ items: TaskView[]; total: number }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const now = params.now ?? new Date();
  const { end } = dayBounds(now);
  const filter = { companyId, assigneeId: oid(params.userId), status: { $in: OPEN }, dueDate: { $lt: end }, deletedAt: null };
  const [rows, total] = await Promise.all([
    Task.find(filter).sort({ dueDate: 1, _id: 1 }).limit(params.limit ?? 10).lean<TaskRow[]>(),
    Task.countDocuments(filter),
  ]);
  return { items: await enrich(companyId, rows, now), total };
}

/** M03/B7: sidebar badge of the caller: open tasks assigned to them, and how many of those are overdue. */
export async function countMyOpenTasks(params: { companyId: IdLike; userId: string; now?: Date }): Promise<{ open: number; overdue: number }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { start } = dayBounds(params.now ?? new Date());
  const base = { companyId, assigneeId: oid(params.userId), status: { $in: OPEN }, deletedAt: null };
  const [open, overdue] = await Promise.all([Task.countDocuments(base), Task.countDocuments({ ...base, dueDate: { $lt: start } })]);
  return { open, overdue };
}
