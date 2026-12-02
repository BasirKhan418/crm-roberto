/**
 * M05/B1: project assignments (who works where and when). Every function takes companyId first and filters by it
 * (00-GROUND-RULES §3); the project and the user are checked to belong to the same company before saving.
 * Writes: audit entry, in-app notification "assignment_created" to the assigned person (not the actor), planning
 * cache invalidation and (M05/B5) reminder scheduling.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import { createActivityLog } from "@/db/repository/activity";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { addDays, ASSIGNMENT_MAX_DAYS, dateToDay, dayToDate, type AssignmentRole } from "@/lib/planning/constants";
import type { CreateAssignmentInput, UpdateAssignmentInput } from "@/validators/planning.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
type Failure = { success: false; status: number; message: string; field?: string };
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
const ASSIGNMENT_FIELDS = "_id companyId projectId userId role startDate endDate startTime departureTime instructions createdBy updatedBy deletedAt createdAt updatedAt";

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
  const projects = await Project.find({ _id: { $in: [...new Set(others.map((row) => String(row.projectId)))].map(oid) }, companyId: params.companyId, deletedAt: null })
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

async function afterChange(companyId: ObjectIdT, change: AssignmentChange): Promise<void> {
  await invalidatePlanningCache(companyId);
  for (const listener of listeners) {
    try {
      await listener(companyId, change);
    } catch (error) {
      console.error("[assignments] listener failed", { assignmentId: String(change.assignment._id), kind: change.kind, error });
    }
  }
}

/** assignment_created: bell entry (ActivityLog) + Notification to the planned person, unless they planned themselves. */
async function notifyAssigned(params: { companyId: ObjectIdT; project: ProjectRef; assignment: AssignmentRow; actorId: string }) {
  if (String(params.assignment.userId) === params.actorId) return;
  const recipient = await User.findOne({ _id: params.assignment.userId, companyId: params.companyId, account_status: { $ne: "suspended" }, accessRevokedAt: null })
    .select("_id locale")
    .lean<{ _id: ObjectIdT; locale?: string | null } | null>();
  if (!recipient) return;
  const locale = recipient.locale === "en" ? "en" : "fr";
  const from = dateToDay(params.assignment.startDate);
  const to = dateToDay(params.assignment.endDate);
  try {
    await createActivityLog(
      String(recipient._id),
      {
        action: "assignment_created",
        entityType: "assignment",
        entityName: `${params.project.number} · ${params.project.name}`,
        entityId: String(params.assignment._id),
        metadata: { projectId: String(params.project._id), startDate: from, endDate: to },
      },
      String(params.companyId)
    );
    await Notification.create({
      companyId: params.companyId,
      userId: recipient._id,
      type: "assignment_created",
      title: translate(locale, "planning.notification.assignedTitle", { number: params.project.number }),
      message: translate(locale, "planning.notification.assignedMessage", { name: params.project.name, from, to }),
      link: "/field",
      entityType: "assignment",
      entityId: params.assignment._id,
    });
  } catch (error) {
    console.error("[assignments] notification failed", { assignmentId: String(params.assignment._id), error });
  }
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
    instructions: row.instructions ?? "",
  };
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

export async function createAssignment(params: {
  companyId: IdLike;
  projectId: string;
  actorId: string;
  input: CreateAssignmentInput;
  ipAddress?: string | null;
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
    await notifyAssigned({ companyId, project, assignment: updated, actorId: params.actorId });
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
  await afterChange(companyId, { kind: "deleted", assignment: { ...current, deletedAt } });
  emitActivityChanged({ userId: params.actorId, type: "deleted" });
  return { success: true, data: { _id: String(current._id) } };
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
