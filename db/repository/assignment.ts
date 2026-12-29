/**
 * M05/B1: project assignments (who works where and when). Every function takes companyId first and filters by it
 * (00-GROUND-RULES §3); the project and the user are checked to belong to the same company before saving.
 * Writes: audit entry, in-app notification "assignment_created" to the assigned person (not the actor), planning
 * cache invalidation and (M05/B5) reminder scheduling.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { assignmentCandidate, findPlanningConflicts } from "@/db/repository/planning-conflicts";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import type { PlanningConflict } from "@/lib/planning/conflicts";
import { addDays, ASSIGNMENT_MAX_DAYS, dateToDay, dayToDate, type AssignmentRole } from "@/lib/planning/constants";
import type { CreateAssignmentInput, UpdateAssignmentInput } from "@/validators/planning.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
type Failure = { success: false; status: number; message: string; field?: string; details?: { conflicts: PlanningConflict[] } };
export type AssignmentResult<T> = { success: true; data: T } | Failure;

export type AssignmentRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  userId: ObjectIdT;
  role: AssignmentRole;
  startDate: Date;
  endDate: Date;
  startTime: string | null;
  departureTime: string | null;
  endTime?: string | null;
  intervention?: string;
  teamId?: ObjectIdT | null;
  batchId?: string | null;
  instructions: string;
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type AssignmentView = {
  _id: string;
  projectId: string;
  userId: string;
  user: { _id: string; name: string } | null;
  role: AssignmentRole;
  startDate: string;
  endDate: string;
  startTime: string | null;
  departureTime: string | null;
  endTime: string | null;
  intervention: string;
  teamId: string | null;
  batchId: string | null;
  instructions: string;
  createdAt: string | null;
  updatedAt: string | null;
};

/** Same person already planned elsewhere on overlapping days: a warning, never an error (M05 §B1.2). */
export type AssignmentWarning = {
  code: "double_booked";
  assignmentId: string;
  projectId: string;
  projectNumber: string;
  projectName: string;
  startDate: string;
  endDate: string;
};

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

const CLOSED_PROJECT_STATUSES = new Set(["completed", "cancelled"]);
const ASSIGNMENT_FIELDS = "_id companyId projectId userId role startDate endDate startTime departureTime endTime intervention teamId batchId instructions createdBy updatedBy deletedAt createdAt updatedAt";

type ProjectRef = { _id: ObjectIdT; number: string; name: string; status: string };

async function findProject(companyId: ObjectIdT, projectId: string): Promise<ProjectRef | null> {
  if (!isValidId(projectId)) return null;
  return Project.findOne({ _id: oid(projectId), companyId, deletedAt: null }).select("_id number name status").lean<ProjectRef | null>();
}

/** Active member of the company that may be planned (not suspended / revoked / external accountant). */
export async function findAssignableUser(companyId: ObjectIdT, userId: string): Promise<{ _id: ObjectIdT; name: string; locale?: string | null } | null> {
  if (!isValidId(userId)) return null;
  return User.findOne({
    _id: oid(userId),
    companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
    role: { $nin: ["external_accountant", "super_admin"] },
  })
    .select("_id name locale")
    .lean<{ _id: ObjectIdT; name: string; locale?: string | null } | null>();
}

export function serializeAssignment(row: AssignmentRow, names: Map<string, string> = new Map()): AssignmentView {
  const userId = String(row.userId);
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    userId,
    user: names.has(userId) ? { _id: userId, name: names.get(userId) as string } : null,
    role: row.role,
    startDate: dateToDay(row.startDate),
    endDate: dateToDay(row.endDate),
    startTime: row.startTime ?? null,
    departureTime: row.departureTime ?? null,
    endTime: row.endTime ?? null,
    intervention: row.intervention ?? "",
    teamId: row.teamId ? String(row.teamId) : null,
    batchId: row.batchId ?? null,
    instructions: row.instructions ?? "",
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}

async function userNames(companyId: ObjectIdT, ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(String))].filter(isValidId);
  if (unique.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: unique.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name]));
}

/** Other live assignments of the same person on overlapping days in another project. */
export async function findAssignmentWarnings(params: {
  companyId: ObjectIdT;
  userId: ObjectIdT;
  projectId: ObjectIdT;
  startDate: Date;
  endDate: Date;
  excludeId?: ObjectIdT | null;
}): Promise<AssignmentWarning[]> {
  const filter: Record<string, unknown> = {
    companyId: params.companyId,
    userId: params.userId,
    startDate: { $lte: params.endDate },
    endDate: { $gte: params.startDate },
    deletedAt: null,
    projectId: { $ne: params.projectId },
  };
  if (params.excludeId) filter._id = { $ne: params.excludeId };
  const others = await ProjectAssignment.find(filter).select("_id projectId startDate endDate").limit(50).lean<Array<Pick<AssignmentRow, "_id" | "projectId" | "startDate" | "endDate">>>();
  if (others.length === 0) return [];
  const projects = await Project.find({ _id: { $in: [...new Set(others.map((row) => String(row.projectId)))].map(oid) }, companyId: params.companyId, deletedAt: null, status: { $ne: "cancelled" } })
    .select("_id number name")
    .lean<Array<{ _id: ObjectIdT; number: string; name: string }>>();
  const byId = new Map(projects.map((row) => [String(row._id), row]));
  return others
    .filter((row) => byId.has(String(row.projectId)))
    .map((row) => {
      const project = byId.get(String(row.projectId)) as { number: string; name: string };
      return {
        code: "double_booked" as const,
        assignmentId: String(row._id),
        projectId: String(row.projectId),
        projectNumber: project.number,
        projectName: project.name,
        startDate: dateToDay(row.startDate),
        endDate: dateToDay(row.endDate),
      };
    });
}

// ── side effects ─────────────────────────────────────────────────────────────

type AssignmentChange = { kind: "created" | "updated" | "deleted"; assignment: AssignmentRow };
type AssignmentListener = (companyId: ObjectIdT, change: AssignmentChange) => Promise<void>;
const listeners: AssignmentListener[] = [];

/** M05/B5 registers the reminder scheduler here (keeps this repository free of the reminder imports). */
export function onAssignmentChange(listener: AssignmentListener): void {
  if (!listeners.includes(listener)) listeners.push(listener);
}

/**
 * M05/B5: the reminder scheduler (lib/reminders/schedule-construction.ts) registers its listener when loaded; it
 * imports this repository, so it is loaded lazily on the first change (M05-D18 pattern).
 */
let reminderListeners: Promise<unknown> | null = null;
function loadReminderListeners(): Promise<unknown> {
  reminderListeners ??= import("@/lib/reminders/schedule-construction").catch((error) => {
    reminderListeners = null;
    console.error("[assignments] reminder scheduler unavailable", error);
  });
  return reminderListeners;
}

async function afterChange(companyId: ObjectIdT, change: AssignmentChange): Promise<void> {
  await invalidatePlanningCache(companyId);
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  await loadReminderListeners();
  for (const listener of listeners) {
    try {
      await listener(companyId, change);
    } catch (error) {
      console.error("[assignments] listener failed", { assignmentId: String(change.assignment._id), kind: change.kind, error });
    }
  }
}

/** assignment_created: bell entry + Notification (+ push, M05/B4) to the planned person, unless they planned themselves. */
async function notifyAssigned(params: { companyId: ObjectIdT; project: ProjectRef; assignment: AssignmentRow; actorId: string }) {
  const from = dateToDay(params.assignment.startDate);
  const to = dateToDay(params.assignment.endDate);
  await notifyUsers({
    companyId: params.companyId,
    userIds: [params.assignment.userId],
    excludeUserId: params.actorId,
    type: "assignment_created",
    entityType: "assignment",
    entityId: params.assignment._id,
    entityName: `${params.project.number} · ${params.project.name}`,
    metadata: { projectId: String(params.project._id), startDate: from, endDate: to },
    link: "/field",
    title: (locale) => translate(locale, "planning.notification.assignedTitle", { number: params.project.number }),
    message: (locale) => translate(locale, "planning.notification.assignedMessage", { name: params.project.name, from, to }),
    push: true,
  });
}

/**
 * Universal Planning spec §7: the planned person is told when a confirmed assignment is changed, moved or cancelled
 * (not when they did it themselves).
 */
async function notifyChange(params: { companyId: ObjectIdT; project: ProjectRef; assignment: AssignmentRow; actorId: string; kind: "changed" | "cancelled" }) {
  const from = dateToDay(params.assignment.startDate);
  const to = dateToDay(params.assignment.endDate);
  const hours = params.assignment.startTime ? ` ${params.assignment.startTime}${params.assignment.endTime ? `–${params.assignment.endTime}` : ""}` : "";
  await notifyUsers({
    companyId: params.companyId,
    userIds: [params.assignment.userId],
    excludeUserId: params.actorId,
    type: params.kind === "changed" ? "assignment_changed" : "assignment_cancelled",
    entityType: "assignment",
    entityId: params.assignment._id,
    entityName: `${params.project.number} · ${params.project.name}`,
    metadata: { projectId: String(params.project._id), startDate: from, endDate: to },
    link: "/planning",
    title: (locale) => translate(locale, params.kind === "changed" ? "planner.notification.changedTitle" : "planner.notification.cancelledTitle", { name: params.project.name }),
    message: (locale) => translate(locale, "planner.notification.message", { name: params.project.name, from, to, hours }),
    push: true,
  });
}

function auditable(row: AssignmentRow): Record<string, unknown> {
  return {
    projectId: String(row.projectId),
    userId: String(row.userId),
    role: row.role,
    startDate: dateToDay(row.startDate),
    endDate: dateToDay(row.endDate),
    startTime: row.startTime ?? null,
    departureTime: row.departureTime ?? null,
    endTime: row.endTime ?? null,
    intervention: row.intervention ?? "",
    teamId: row.teamId ? String(row.teamId) : null,
    instructions: row.instructions ?? "",
  };
}

/**
 * Universal Planning spec P05: the person must be free on those days and hours (other assignments, bookings,
 * approved absences, blocking internal events). Returns the 409 failure, or null when the save may go on.
 */
async function conflictFailure(params: {
  companyId: ObjectIdT;
  userId: string;
  startDay: string;
  endDay: string;
  startTime: string | null;
  endTime: string | null;
  excludeAssignmentId?: string | null;
  batchId?: string | null;
  locale?: "en" | "fr";
}): Promise<Failure | null> {
  const settings = (await loadCompanyPlanningContext(params.companyId)).planning;
  const conflicts = await findPlanningConflicts({
    companyId: params.companyId,
    candidate: assignmentCandidate({ userId: params.userId, startDay: params.startDay, endDay: params.endDay, startTime: params.startTime, endTime: params.endTime }, settings),
    exclude: { assignmentIds: params.excludeAssignmentId ? [params.excludeAssignmentId] : [], batchId: params.batchId ?? null },
    locale: params.locale,
    settings,
  });
  if (conflicts.length === 0) return null;
  return { success: false, status: 409, message: createI18nKey("planner.errors.conflict"), details: { conflicts } };
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

export async function createAssignment(params: {
  companyId: IdLike;
  projectId: string;
  actorId: string;
  input: CreateAssignmentInput;
  ipAddress?: string | null;
  /** Universal Planning: the booking this row belongs to (several people / resources saved together). */
  batchId?: string | null;
  locale?: "en" | "fr";
  /** The caller already checked the whole booking (planner bookings). */
  skipConflictCheck?: boolean;
}): Promise<AssignmentResult<{ assignment: AssignmentView; warnings: AssignmentWarning[] }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project) return fail(404, "planning.errors.projectNotFound");
  if (CLOSED_PROJECT_STATUSES.has(project.status)) return fail(409, "planning.errors.projectClosed");
  const user = await findAssignableUser(companyId, params.input.userId);
  if (!user) return fail(400, "planning.errors.userNotAssignable", "userId");

  const startDate = dayToDate(params.input.startDate);
  const endDate = dayToDate(params.input.endDate);
  if (!params.skipConflictCheck) {
    const conflict = await conflictFailure({
      companyId,
      userId: String(user._id),
      startDay: params.input.startDate,
      endDay: params.input.endDate,
      startTime: params.input.startTime ?? null,
      endTime: params.input.endTime ?? null,
      batchId: params.batchId ?? null,
      locale: params.locale,
    });
    if (conflict) return conflict;
  }
  const created = (
    await ProjectAssignment.create({
      companyId,
      projectId: project._id,
      userId: user._id,
      role: params.input.role ?? "worker",
      startDate,
      endDate,
      startTime: params.input.startTime ?? null,
      departureTime: params.input.departureTime ?? null,
      endTime: params.input.endTime ?? null,
      intervention: params.input.intervention ?? "",
      teamId: params.input.teamId && isValidId(params.input.teamId) ? oid(params.input.teamId) : null,
      batchId: params.batchId ?? null,
      instructions: params.input.instructions ?? "",
      createdBy: oid(params.actorId),
      updatedBy: oid(params.actorId),
    })
  ).toObject() as AssignmentRow;

  const warnings = await findAssignmentWarnings({ companyId, userId: user._id, projectId: project._id, startDate, endDate, excludeId: created._id });
  await recordAuditLog({
    entityType: "assignment",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actorId,
    newValue: auditable(created),
    ipAddress: params.ipAddress,
  });
  await notifyAssigned({ companyId, project, assignment: created, actorId: params.actorId });
  await afterChange(companyId, { kind: "created", assignment: created });
  emitActivityChanged({ userId: params.actorId, type: "created" });
  return { success: true, data: { assignment: serializeAssignment(created, new Map([[String(user._id), user.name]])), warnings } };
}

async function findAssignment(companyId: ObjectIdT, projectId: ObjectIdT, assignmentId: string): Promise<AssignmentRow | null> {
  if (!isValidId(assignmentId)) return null;
  return ProjectAssignment.findOne({ _id: oid(assignmentId), companyId, projectId, deletedAt: null }).select(ASSIGNMENT_FIELDS).lean<AssignmentRow | null>();
}

export async function updateAssignment(params: {
  companyId: IdLike;
  projectId: string;
  assignmentId: string;
  actorId: string;
  input: UpdateAssignmentInput;
  ipAddress?: string | null;
  locale?: "en" | "fr";
  /** The caller already checked the whole booking (planner bookings). */
  skipConflictCheck?: boolean;
}): Promise<AssignmentResult<{ assignment: AssignmentView; warnings: AssignmentWarning[] }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project) return fail(404, "planning.errors.projectNotFound");
  const current = await findAssignment(companyId, project._id, params.assignmentId);
  if (!current) return fail(404, "planning.errors.assignmentNotFound");
  if (CLOSED_PROJECT_STATUSES.has(project.status)) return fail(409, "planning.errors.projectClosed");

  const input = params.input;
  const startDay = input.startDate ?? dateToDay(current.startDate);
  const endDay = input.endDate ?? dateToDay(current.endDate);
  if (endDay < startDay) return fail(400, "planning.validation.endBeforeStart", "endDate");

  const set: Record<string, unknown> = { updatedBy: oid(params.actorId), startDate: dayToDate(startDay), endDate: dayToDate(endDay) };
  if (input.role !== undefined) set.role = input.role;
  if (input.startTime !== undefined) set.startTime = input.startTime;
  if (input.departureTime !== undefined) set.departureTime = input.departureTime;
  if (input.instructions !== undefined) set.instructions = input.instructions;
  if (input.endTime !== undefined) set.endTime = input.endTime;
  if (input.intervention !== undefined) set.intervention = input.intervention;
  if (input.teamId !== undefined) set.teamId = input.teamId && isValidId(input.teamId) ? oid(input.teamId) : null;
  const startTime = input.startTime !== undefined ? input.startTime ?? null : current.startTime ?? null;
  const endTime = input.endTime !== undefined ? input.endTime ?? null : current.endTime ?? null;
  if (startTime && endTime && endTime <= startTime) return fail(400, "planner.validation.endBeforeStart", "endTime");
  // Only a change of days or hours is checked: an old overlap does not block editing the instructions.
  const moved = startDay !== dateToDay(current.startDate) || endDay !== dateToDay(current.endDate) || startTime !== (current.startTime ?? null) || endTime !== (current.endTime ?? null);
  if (moved && !params.skipConflictCheck) {
    const conflict = await conflictFailure({
      companyId,
      userId: String(current.userId),
      startDay,
      endDay,
      startTime,
      endTime,
      excludeAssignmentId: String(current._id),
      batchId: current.batchId ?? null,
      locale: params.locale,
    });
    if (conflict) return conflict;
  }

  const updated = await ProjectAssignment.findOneAndUpdate({ _id: current._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after" })
    .select(ASSIGNMENT_FIELDS)
    .lean<AssignmentRow | null>();
  if (!updated) return fail(404, "planning.errors.assignmentNotFound");

  const before = auditable(current);
  const after = auditable(updated);
  const changed = Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (changed.length > 0) {
    await recordAuditLog({
      entityType: "assignment",
      entityId: String(updated._id),
      companyId: String(companyId),
      action: "updated",
      performedBy: params.actorId,
      oldValue: Object.fromEntries(changed.map((key) => [key, before[key]])),
      newValue: Object.fromEntries(changed.map((key) => [key, after[key]])),
      ipAddress: params.ipAddress,
    });
    await notifyChange({ companyId, project, assignment: updated, actorId: params.actorId, kind: "changed" });
  }
  await afterChange(companyId, { kind: "updated", assignment: updated });
  const warnings = await findAssignmentWarnings({ companyId, userId: updated.userId, projectId: project._id, startDate: updated.startDate, endDate: updated.endDate, excludeId: updated._id });
  return { success: true, data: { assignment: serializeAssignment(updated, await userNames(companyId, [updated.userId])), warnings } };
}

export async function deleteAssignment(params: {
  companyId: IdLike;
  projectId: string;
  assignmentId: string;
  actorId: string;
  ipAddress?: string | null;
  /** No "cancelled" notification (a reassignment notifies the new person instead). */
  silent?: boolean;
}): Promise<AssignmentResult<{ _id: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project) return fail(404, "planning.errors.projectNotFound");
  const current = await findAssignment(companyId, project._id, params.assignmentId);
  if (!current) return fail(404, "planning.errors.assignmentNotFound");
  const deletedAt = new Date();
  const result = await ProjectAssignment.updateOne({ _id: current._id, companyId, deletedAt: null }, { $set: { deletedAt, updatedBy: oid(params.actorId) } });
  if (result.modifiedCount !== 1) return fail(404, "planning.errors.assignmentNotFound");
  await recordAuditLog({
    entityType: "assignment",
    entityId: String(current._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.actorId,
    oldValue: auditable(current),
    ipAddress: params.ipAddress,
  });
  if (!params.silent) await notifyChange({ companyId, project, assignment: current, actorId: params.actorId, kind: "cancelled" });
  await afterChange(companyId, { kind: "deleted", assignment: { ...current, deletedAt } });
  emitActivityChanged({ userId: params.actorId, type: "deleted" });
  return { success: true, data: { _id: String(current._id) } };
}

/**
 * Client list 23 Dec 2026 §6: ends a running assignment on `day` (its project was cancelled), whatever the project's
 * status: updateAssignment refuses closed projects. True when the end date moved; the reminders are re-planned anyway.
 */
export async function endAssignment(params: { companyId: IdLike; projectId: string; assignmentId: string; day: string; actorId: string; ipAddress?: string | null; /** The person is not told. */ silent?: boolean }): Promise<boolean> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  const current = project ? await findAssignment(companyId, project._id, params.assignmentId) : null;
  if (!project || !current || dateToDay(current.startDate) > params.day) return false;
  const moves = dateToDay(current.endDate) > params.day;
  const updated = moves
    ? await ProjectAssignment.findOneAndUpdate({ _id: current._id, companyId, deletedAt: null }, { $set: { endDate: dayToDate(params.day), updatedBy: oid(params.actorId) } }, { returnDocument: "after" })
        .select(ASSIGNMENT_FIELDS)
        .lean<AssignmentRow | null>()
    : current;
  if (!updated) return false;
  if (moves) {
    await recordAuditLog({
      entityType: "assignment",
      entityId: String(updated._id),
      companyId: String(companyId),
      action: "updated",
      performedBy: params.actorId,
      oldValue: { endDate: dateToDay(current.endDate) },
      newValue: { endDate: params.day },
      ipAddress: params.ipAddress,
    });
    if (!params.silent) await notifyChange({ companyId, project, assignment: updated, actorId: params.actorId, kind: "changed" });
  }
  await afterChange(companyId, { kind: "updated", assignment: updated });
  return moves;
}

/**
 * Puts back what a departure took out of the planning (the departure was cancelled): the removed assignment, or its
 * former end. Nothing on a project closed since, or on an assignment changed in the meantime.
 */
export async function restoreAssignment(params: { companyId: IdLike; projectId: string; assignmentId: string; endedOn: string | null; endDay: string; actorId: string; ipAddress?: string | null }): Promise<boolean> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project || CLOSED_PROJECT_STATUSES.has(project.status) || !isValidId(params.assignmentId)) return false;
  const [state, change] = params.endedOn
    ? [{ deletedAt: null, endDate: dayToDate(params.endedOn) }, { endDate: dayToDate(params.endDay) }]
    : [{ deletedAt: { $ne: null }, endDate: dayToDate(params.endDay) }, { deletedAt: null }];
  const updated = await ProjectAssignment.findOneAndUpdate({ _id: oid(params.assignmentId), companyId, projectId: project._id, ...state }, { $set: { ...change, updatedBy: oid(params.actorId) } }, { returnDocument: "after" })
    .select(ASSIGNMENT_FIELDS)
    .lean<AssignmentRow | null>();
  if (!updated) return false;
  await recordAuditLog({ entityType: "assignment", entityId: String(updated._id), companyId: String(companyId), action: "restored", performedBy: params.actorId, newValue: auditable(updated), ipAddress: params.ipAddress });
  await afterChange(companyId, { kind: params.endedOn ? "updated" : "created", assignment: updated });
  return true;
}

/** Assignments of one project (null = project absent / deleted / another company → 404), optionally limited to a range. */
export async function listProjectAssignments(params: { companyId: IdLike; projectId: string; from?: string; to?: string }): Promise<AssignmentView[] | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project) return null;
  const filter: Record<string, unknown> = { companyId, projectId: project._id, deletedAt: null };
  if (params.to) filter.startDate = { $lte: dayToDate(params.to) };
  if (params.from) filter.endDate = { $gte: dayToDate(params.from) };
  const rows = await ProjectAssignment.find(filter).sort({ startDate: 1, _id: 1 }).limit(1000).select(ASSIGNMENT_FIELDS).lean<AssignmentRow[]>();
  const names = await userNames(companyId, rows.map((row) => row.userId));
  return rows.map((row) => serializeAssignment(row, names));
}

/** Live assignments overlapping [from, to] (day strings), optionally of one user. Uses {companyId, userId, startDate, endDate} with a user. */
export async function listAssignmentsInRange(params: { companyId: IdLike; from: string; to: string; userId?: string | null }): Promise<AssignmentRow[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: oid(params.companyId) };
  if (params.userId) filter.userId = oid(params.userId);
  filter.startDate = { $lte: dayToDate(params.to) };
  filter.endDate = { $gte: dayToDate(params.from) };
  filter.deletedAt = null;
  return ProjectAssignment.find(filter).select(ASSIGNMENT_FIELDS).lean<AssignmentRow[]>();
}

/**
 * M05 §4.1: a project created from a quote (M04) gets one assignment per default-team member for the project's
 * date range (supervisor → role supervisor, team → worker). Nothing when the project has no complete date range.
 * Runs after the project's commit; a failure is logged and never undoes the project.
 */
export async function createAssignmentsForProjectTeam(params: {
  companyId: IdLike;
  project: { _id: IdLike; startDate?: Date | null; endDate?: Date | null; supervisorId?: IdLike | null; teamUserIds?: IdLike[] | null };
  actorId: string;
  ipAddress?: string | null;
}): Promise<number> {
  const { project } = params;
  if (!project.startDate || !project.endDate) return 0;
  const startDate = dateToDay(project.startDate);
  const projectEnd = dateToDay(project.endDate);
  if (projectEnd < startDate) return 0;
  // Same bound as a manual assignment (ASSIGNMENT_MAX_DAYS); a longer site is extended by hand in the planning.
  const capped = addDays(startDate, ASSIGNMENT_MAX_DAYS - 1);
  const endDate = projectEnd < capped ? projectEnd : capped;
  const members: Array<{ userId: string; role: AssignmentRole }> = [];
  if (project.supervisorId) members.push({ userId: String(project.supervisorId), role: "supervisor" });
  for (const id of project.teamUserIds ?? []) {
    if (!members.some((member) => member.userId === String(id))) members.push({ userId: String(id), role: "worker" });
  }
  let created = 0;
  for (const member of members) {
    try {
      const result = await createAssignment({
        companyId: params.companyId,
        projectId: String(project._id),
        actorId: params.actorId,
        input: { userId: member.userId, role: member.role, startDate, endDate, startTime: null, departureTime: null, instructions: "" },
        ipAddress: params.ipAddress,
      });
      if (result.success) created += 1;
    } catch (error) {
      console.error("[assignments] default team assignment failed", { projectId: String(project._id), userId: member.userId, error });
    }
  }
  return created;
}
