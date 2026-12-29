/**
 * M03/B6: time entries (basic time tracking). Every query filters { companyId } first.
 *
 * Rights (moduleKey "projects"): view reads own entries; edit creates own; projects:manage reads/creates/edits
 * entries of anyone. The worker edits/deletes their own entry within 7 days of creating it (M03-D41).
 * The project must be visible to the caller (D7), a task must belong to the same project (or to none),
 * and one user may not exceed 24 h on one day across entries (409 time.dayLimit, re-checked after the write).
 * costRateSnapshot = the user's hourlyCostRate at creation; the routes strip it (and `cost`, totals' costs) without
 * projectFinancials. 29 Dec 2026: an entry made from an approved clock-in is only changed through that clock-in.
 * Client report 17 Dec 2026 (R2): a null snapshot is costed at the worker's current hourlyCostRate. Writes are audited (entityType "timeEntry").
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import Task from "@/db/models/Task";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkShift from "@/db/models/WorkShift";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { findVisibleProject, projectVisibilityFilter, type ProjectAccess } from "@/db/repository/project";
import { emitActivityChanged } from "@/lib/activity-events";
import { createI18nKey } from "@/lib/i18n/messages";
import { roundMoney, roundQty } from "@/lib/money";
import { projectReadOnlyFailure, projectWriteFailure } from "@/lib/projects/write-guard";
import { dateToDay, dayToDate, exceedsDayLimit, isTooFarInFuture, MAX_DAY_HOURS, withinEditWindow } from "@/lib/time-entries/rules";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { CreateTimeEntryInput, TimeEntryListQuery, UpdateTimeEntryInput } from "@/validators/time-entry.schema";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { labourCostCentsExpression } from "@/db/repository/profitability";
import { effectiveCostRate, fallbackCostRateStages, loadWorkers, workerIdOf, workerKey } from "@/db/repository/time-entry-rate";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type TimeEntryResult<T> = { success: true; data: T } | Failure;

/** Caller context: `canManage` = projects:manage (entries of everyone). */
export type TimeEntryAccess = { userId: string; role: string; canManage: boolean };

export type TimeEntryRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  taskId?: ObjectIdT | null;
  /** Null for an employee without a user account (`employeeId` says who). */
  userId?: ObjectIdT | null;
  employeeId?: ObjectIdT | null;
  /** The approved clock-in the hours come from. */
  shiftId?: ObjectIdT | null;
  date: Date;
  hours: number;
  note?: string | null;
  billable: boolean;
  costRateSnapshot?: number | null;
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type TimeEntryView = Omit<TimeEntryRow, "deletedAt" | "date" | "shiftId"> & {
  /** Calendar day "YYYY-MM-DD". */
  date: string;
  /** hours × costRateSnapshot (null without a rate). Stripped with costRateSnapshot without projectFinancials. */
  cost: number | null;
  userName: string | null;
  project: { _id: string; number: string; name: string } | null;
  task: { _id: string; title: string } | null;
  /** The caller may change/delete it now. */
  editable: boolean;
  /** From an approved clock-in: corrected in Human resources → Working hours. */
  fromShift: boolean;
};

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

function projectAccess(access: TimeEntryAccess): ProjectAccess {
  return { userId: access.userId, role: access.role, canManage: access.canManage };
}

function canChange(access: TimeEntryAccess, row: Pick<TimeEntryRow, "userId" | "createdAt">, now: Date): boolean {
  if (access.canManage) return true;
  return String(row.userId ?? "") === access.userId && withinEditWindow(row.createdAt ?? null, now);
}

/** Sum of the user's hours on `date` (other entries only). */
async function hoursOnDay(companyId: ObjectIdT, userId: ObjectIdT, date: Date, excludeId?: ObjectIdT): Promise<number> {
  const match: Record<string, unknown> = { companyId, userId, date, deletedAt: null };
  if (excludeId) match._id = { $ne: excludeId };
  const [row] = await TimeEntry.aggregate<{ hours: number }>([{ $match: match }, { $group: { _id: null, hours: { $sum: "$hours" } } }]);
  return row?.hours ?? 0;
}

/** Ids of the entries that come from a clock-in (those of before `shiftId` existed are known by the shift only). */
async function shiftEntryIds(rows: ReadonlyArray<Pick<TimeEntryRow, "_id" | "shiftId">>): Promise<Set<string>> {
  const unmarked = rows.filter((row) => !row.shiftId).map((row) => row._id);
  const older = unmarked.length ? await WorkShift.distinct("timeEntryId", { timeEntryId: { $in: unmarked } }) : [];
  return new Set([...rows.filter((row) => row.shiftId).map((row) => String(row._id)), ...older.map(String)]);
}

async function toViews(rows: TimeEntryRow[], access: TimeEntryAccess, now = new Date()): Promise<TimeEntryView[]> {
  const projectIds = [...new Set(rows.map((row) => String(row.projectId)))];
  const taskIds = [...new Set(rows.filter((row) => row.taskId).map((row) => String(row.taskId)))];
  const companyIds = [...new Set(rows.map((row) => String(row.companyId)))].map(oid);
  const [workers, fromShifts, projects, tasks] = await Promise.all([
    loadWorkers({ $in: companyIds }, rows.flatMap((row) => [row.userId, row.employeeId]).filter(Boolean).map(String)),
    shiftEntryIds(rows),
    projectIds.length
      ? Project.find({ _id: { $in: projectIds.map(oid) }, companyId: { $in: companyIds } }).select("_id number name").lean<Array<{ _id: ObjectIdT; number: string; name: string }>>()
      : [],
    taskIds.length ? Task.find({ _id: { $in: taskIds.map(oid) }, companyId: { $in: companyIds } }).select("_id title").lean<Array<{ _id: ObjectIdT; title: string }>>() : [],
  ]);
  const projectOf = new Map(projects.map((project) => [String(project._id), { _id: String(project._id), number: project.number, name: project.name }]));
  const taskOf = new Map(tasks.map((task) => [String(task._id), { _id: String(task._id), title: task.title }]));
  return rows.map((row) => {
    const { deletedAt: _deleted, shiftId: _shift, date, ...rest } = row;
    void _deleted;
    void _shift;
    const fromShift = fromShifts.has(String(row._id));
    // Client report 17 Dec 2026 (R2): no snapshot → the worker's current hourly cost rate.
    const rate = effectiveCostRate(row.costRateSnapshot, workers.get(String(row.userId ?? ""))?.rate ?? workers.get(String(row.employeeId ?? ""))?.rate);
    return {
      ...rest,
      date: dateToDay(new Date(date)),
      cost: rate === null ? null : roundMoney(row.hours * rate),
      userName: workers.get(workerIdOf(row))?.name ?? null,
      project: projectOf.get(String(row.projectId)) ?? null,
      task: row.taskId ? taskOf.get(String(row.taskId)) ?? null : null,
      editable: !fromShift && canChange(access, row, now),
      fromShift,
    };
  });
}

/**
 * GET /api/time-entries totals. Client report 17 Dec 2026 (R1): `cost` / `hoursWithoutRate` (euros HT, R2 fallback
 * rate) are removed by the route without projectFinancials (stripFinancials removes every `cost` key).
 */
export type TimeEntryTotals = {
  hours: number;
  cost: number;
  hoursWithoutRate: number;
  /** `userId`: the account, or the employee file of someone without one. */
  byUser: Array<{ userId: string; userName: string | null; hours: number; cost: number; hoursWithoutRate: number }>;
};

/** Ids of the projects the caller can see (null = all of the company). */
async function visibleProjectIds(companyId: ObjectIdT, access: TimeEntryAccess): Promise<ObjectIdT[] | null> {
  const visibility = projectVisibilityFilter(projectAccess(access));
  if (!visibility) return null;
  const rows = await Project.find({ companyId, deletedAt: null, ...visibility }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  return rows.map((row) => row._id);
}

export async function listTimeEntries(params: {
  companyId: IdLike;
  access: TimeEntryAccess;
  query: TimeEntryListQuery;
}): Promise<TimeEntryResult<{ items: TimeEntryView[]; pagination: PaginationMeta; totals: TimeEntryTotals }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { access, query } = params;
  const filter: Record<string, unknown> = { companyId, deletedAt: null };

  const requestedUser = query.userId === "me" ? access.userId : query.userId;
  if (!access.canManage) {
    if (requestedUser && requestedUser !== access.userId) return fail(403, "time.forbiddenOther", "userId");
    filter.userId = oid(access.userId);
  } else if (requestedUser) {
    filter.userId = oid(requestedUser);
  }

  if (query.projectId) {
    const project = await findVisibleProject({ companyId, access: projectAccess(access), id: query.projectId });
    if (!project) return fail(404, "projects.notFound");
    filter.projectId = project._id;
  } else {
    const ids = await visibleProjectIds(companyId, access);
    if (ids) filter.projectId = { $in: ids };
  }
  if (query.from || query.to) {
    filter.date = { ...(query.from ? { $gte: dayToDate(query.from) } : {}), ...(query.to ? { $lte: dayToDate(query.to) } : {}) };
  }

  const skip = (query.page - 1) * query.limit;
  const [rows, total, byUser] = await Promise.all([
    TimeEntry.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(query.limit).lean<TimeEntryRow[]>(),
    TimeEntry.countDocuments(filter),
    // Client report 17 Dec 2026 (R1): the cost next to the hours (each entry rounded once, R2 fallback rate).
    TimeEntry.aggregate<{ _id: ObjectIdT; hours: number; cents: number; unrated: number }>([
      { $match: filter },
      ...fallbackCostRateStages(companyId),
      {
        $group: {
          _id: workerKey,
          hours: { $sum: "$hours" },
          cents: { $sum: labourCostCentsExpression },
          unrated: { $sum: { $cond: [{ $isNumber: "$costRateSnapshot" }, 0, "$hours"] } },
        },
      },
    ]),
  ]);
  const workers = await loadWorkers(companyId, byUser.map((row) => String(row._id)));
  return {
    success: true,
    data: {
      items: await toViews(rows, access),
      pagination: buildPagination(query.page, query.limit, total),
      totals: {
        hours: roundQty(byUser.reduce((sum, row) => sum + row.hours, 0)),
        cost: roundMoney(byUser.reduce((sum, row) => sum + (Number(row.cents) || 0), 0) / 100),
        hoursWithoutRate: roundQty(byUser.reduce((sum, row) => sum + (Number(row.unrated) || 0), 0)),
        byUser: byUser
          .map((row) => ({
            userId: String(row._id),
            userName: workers.get(String(row._id))?.name ?? null,
            hours: roundQty(row.hours),
            cost: roundMoney((Number(row.cents) || 0) / 100),
            hoursWithoutRate: roundQty(Number(row.unrated) || 0),
          }))
          .sort((a, b) => (a.userName ?? "").localeCompare(b.userName ?? "")),
      },
    },
  };
}

async function validateTask(companyId: ObjectIdT, projectId: ObjectIdT, taskId: string | null | undefined): Promise<Failure | null> {
  if (!taskId) return null;
  const task = await Task.findOne({ _id: oid(taskId), companyId, deletedAt: null }).select("projectId").lean<{ projectId?: ObjectIdT | null } | null>();
  if (!task || (task.projectId && String(task.projectId) !== String(projectId))) return fail(400, "time.invalidReference", "taskId");
  return null;
}

export async function createTimeEntry(params: {
  companyId: IdLike;
  access: TimeEntryAccess;
  input: CreateTimeEntryInput;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TimeEntryResult<TimeEntryView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { access, input } = params;
  const now = params.now ?? new Date();

  const targetUserId = input.userId ?? access.userId;
  if (targetUserId !== access.userId && !access.canManage) return fail(403, "time.forbiddenOther", "userId");
  if (isTooFarInFuture(input.date, now)) return fail(400, "time.futureDate", "date");

  const project = await findVisibleProject({ companyId, access: projectAccess(access), id: input.projectId });
  if (!project) return fail(404, "projects.notFound");
  // Client report 18 Dec 2026 I4: no hours on a cancelled or closed project (shared guard).
  const readOnly = projectReadOnlyFailure(project, "write", "projectId");
  if (readOnly) return readOnly;

  const worker = await User.findOne({ _id: oid(targetUserId), companyId, account_status: "active", accessRevokedAt: null })
    .select("_id hourlyCostRate")
    .lean<{ _id: ObjectIdT; hourlyCostRate?: number | null } | null>();
  if (!worker) return fail(400, "time.invalidReference", "userId");
  const taskFailure = await validateTask(companyId, project._id, input.taskId);
  if (taskFailure) return taskFailure;

  const date = dayToDate(input.date);
  // The clock-in of that day already brought its hours to this project: typed again they would count twice.
  const sameDay = await TimeEntry.find({ companyId, userId: worker._id, projectId: project._id, date, deletedAt: null }).select("_id shiftId").lean<Array<Pick<TimeEntryRow, "_id" | "shiftId">>>();
  if ((await shiftEntryIds(sameDay)).size > 0) return fail(409, "time.clockedAlready", "date");
  if (exceedsDayLimit(await hoursOnDay(companyId, worker._id, date), input.hours)) return fail(409, "time.dayLimit", "hours");

  const created = await TimeEntry.create({
    companyId,
    projectId: project._id,
    taskId: input.taskId ? oid(input.taskId) : null,
    userId: worker._id,
    date,
    hours: input.hours,
    note: input.note ?? null,
    billable: input.billable ?? true,
    costRateSnapshot: typeof worker.hourlyCostRate === "number" ? worker.hourlyCostRate : null,
    createdBy: oid(access.userId),
    updatedBy: null,
    deletedAt: null,
  });
  // Two concurrent creates can both pass the pre-check: re-check including this entry and undo our own insert.
  if (exceedsDayLimit(await hoursOnDay(companyId, worker._id, date, created._id), input.hours)) {
    await TimeEntry.deleteOne({ _id: created._id, companyId });
    return fail(409, "time.dayLimit", "hours");
  }
  await invalidateConstructionDashboard(companyId); // M08-D18: margin indicator (K17) costs change; never throws.

  await recordAuditLog({
    entityType: "timeEntry",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: access.userId,
    newValue: { projectId: String(project._id), userId: String(worker._id), date: input.date, hours: input.hours },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: access.userId, type: "created" });
  const row = created.toObject() as TimeEntryRow;
  return { success: true, data: (await toViews([row], access, now))[0] };
}

async function findChangeable(companyId: ObjectIdT, access: TimeEntryAccess, id: string, now: Date): Promise<TimeEntryResult<TimeEntryRow & { userId: ObjectIdT }>> {
  if (!isValidId(id)) return fail(404, "time.notFound");
  const row = await TimeEntry.findOne({ _id: oid(id), companyId, deletedAt: null }).lean<TimeEntryRow | null>();
  if (!row) return fail(404, "time.notFound");
  if (!access.canManage && String(row.userId ?? "") !== access.userId) return fail(404, "time.notFound");
  const project = await findVisibleProject({ companyId, access: projectAccess(access), id: String(row.projectId) });
  if (!project) return fail(404, "time.notFound");
  const readOnly = projectReadOnlyFailure(project); // client report 18 Dec 2026 I4: no change, no deletion either
  if (readOnly) return readOnly;
  if ((await shiftEntryIds([row])).size > 0) return fail(409, "time.fromShift");
  if (!canChange(access, row, now)) return fail(403, "time.editWindowClosed");
  return { success: true, data: row as TimeEntryRow & { userId: ObjectIdT } };
}

export async function updateTimeEntry(params: {
  companyId: IdLike;
  access: TimeEntryAccess;
  id: string;
  input: UpdateTimeEntryInput;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TimeEntryResult<TimeEntryView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { access, input } = params;
  const now = params.now ?? new Date();
  const found = await findChangeable(companyId, access, params.id, now);
  if (!found.success) return found;
  const existing = found.data;

  if (input.date !== undefined && isTooFarInFuture(input.date, now)) return fail(400, "time.futureDate", "date");
  if (input.taskId !== undefined) {
    const taskFailure = await validateTask(companyId, existing.projectId, input.taskId);
    if (taskFailure) return taskFailure;
  }
  const date = input.date !== undefined ? dayToDate(input.date) : existing.date;
  const hours = input.hours ?? existing.hours;
  if (exceedsDayLimit(await hoursOnDay(companyId, existing.userId, date, existing._id), hours)) return fail(409, "time.dayLimit", "hours");

  const set: Record<string, unknown> = { updatedBy: oid(access.userId) };
  if (input.date !== undefined) set.date = date;
  if (input.hours !== undefined) set.hours = input.hours;
  if (input.note !== undefined) set.note = input.note ?? null;
  if (input.billable !== undefined) set.billable = input.billable;
  if (input.taskId !== undefined) set.taskId = input.taskId ? oid(input.taskId) : null;
  // Client report B1: the weekly grid edits the day's existing entry, so an entry created before the worker had a
  // rate must pick up the current rate when it is edited (an existing snapshot is never rewritten).
  if (typeof existing.costRateSnapshot !== "number") {
    const worker = await User.findOne({ _id: existing.userId, companyId }).select("hourlyCostRate").lean<{ hourlyCostRate?: number | null } | null>();
    if (typeof worker?.hourlyCostRate === "number") set.costRateSnapshot = worker.hourlyCostRate;
  }

  const updated = await TimeEntry.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after", runValidators: true }).lean<TimeEntryRow | null>();
  if (!updated) return fail(404, "time.notFound");
  if (exceedsDayLimit(await hoursOnDay(companyId, existing.userId, date, existing._id), hours)) {
    // A concurrent write took the remaining hours: restore the previous values.
    await TimeEntry.updateOne(
      { _id: existing._id, companyId },
      { $set: { date: existing.date, hours: existing.hours, note: existing.note ?? null, billable: existing.billable, taskId: existing.taskId ?? null, updatedBy: existing.updatedBy ?? null } }
    );
    return fail(409, "time.dayLimit", "hours");
  }
  await invalidateConstructionDashboard(companyId); // M08-D18: margin indicator (K17) costs change; never throws.

  await recordEntityFieldDiff({
    entityType: "timeEntry",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: access.userId,
    previous: { date: dateToDay(existing.date), hours: existing.hours, note: existing.note ?? null, billable: existing.billable, taskId: existing.taskId ? String(existing.taskId) : null },
    next: { date: dateToDay(updated.date), hours: updated.hours, note: updated.note ?? null, billable: updated.billable, taskId: updated.taskId ? String(updated.taskId) : null },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: access.userId, type: "updated" });
  return { success: true, data: (await toViews([updated], access, now))[0] };
}

export async function softDeleteTimeEntry(params: {
  companyId: IdLike;
  access: TimeEntryAccess;
  id: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TimeEntryResult<{ _id: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const now = params.now ?? new Date();
  const found = await findChangeable(companyId, params.access, params.id, now);
  if (!found.success) return found;
  const result = await TimeEntry.updateOne({ _id: found.data._id, companyId, deletedAt: null }, { $set: { deletedAt: now, updatedBy: oid(params.access.userId) } });
  if (result.modifiedCount === 0) return fail(404, "time.notFound");
  await invalidateConstructionDashboard(companyId); // M08-D18: margin indicator (K17) costs change; never throws.
  await recordAuditLog({
    entityType: "timeEntry",
    entityId: String(found.data._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    oldValue: { date: dateToDay(found.data.date), hours: found.data.hours },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.access.userId, type: "deleted" });
  return { success: true, data: { _id: String(found.data._id) } };
}

// ── hours of approved clock-ins (Human resources, 29 Dec 2026) ───────────────

export type ShiftHours = { _id: ObjectIdT; projectId: ObjectIdT; date: Date; minutes: number; note?: string | null };
type ShiftWorker = { _id: ObjectIdT; userId?: ObjectIdT | null; hourlyCostRate?: number | null };
type ShiftActor = { companyId: ObjectIdT; userId: string; ipAddress?: string | null };

/** The hours this person typed by hand on that project that day (entries made from a clock-in left out). */
export async function typedEntries(companyId: ObjectIdT, userId: ObjectIdT | null | undefined, projectId: ObjectIdT, date: Date): Promise<Array<Pick<TimeEntryRow, "_id" | "hours" | "shiftId">>> {
  if (!userId) return [];
  const rows = await TimeEntry.find({ companyId, userId, projectId, date, deletedAt: null }).select("_id hours shiftId").lean<Array<Pick<TimeEntryRow, "_id" | "hours" | "shiftId">>>();
  const fromShifts = await shiftEntryIds(rows);
  return rows.filter((row) => !fromShifts.has(String(row._id)));
}

const auditShiftEntry = (actor: ShiftActor, entryId: string, action: "created" | "updated" | "deleted", value: Record<string, unknown>) =>
  recordAuditLog({ entityType: "timeEntry", entityId: entryId, companyId: String(actor.companyId), action, performedBy: actor.userId, newValue: value, ipAddress: actor.ipAddress ?? null });

/**
 * Puts the exact minutes of an approved clock-in on its project, for an employee with or without a user account. One
 * clock-in is one entry (unique index on `shiftId`): sent again it is corrected, never added twice. `replaceTyped`
 * removes the hours typed by hand that day, once those of the clock-in are saved.
 */
export async function saveShiftEntry(actor: ShiftActor, shift: ShiftHours, worker: ShiftWorker, options: { replaceTyped?: boolean } = {}): Promise<TimeEntryResult<{ _id: ObjectIdT }>> {
  const { companyId } = actor;
  const by = oid(actor.userId);
  if (!(await Project.exists({ _id: shift.projectId, companyId, deletedAt: null }))) return fail(404, "projects.notFound");
  const refused = await projectWriteFailure(companyId, shift.projectId);
  if (refused) return refused;
  const hours = shift.minutes / 60;
  if (hours > MAX_DAY_HOURS) return fail(409, "time.dayLimit");
  const typed = options.replaceTyped ? await typedEntries(companyId, worker.userId, shift.projectId, shift.date) : [];
  const current = await TimeEntry.findOne({ companyId, shiftId: shift._id, deletedAt: null }).select("_id").lean<{ _id: ObjectIdT } | null>();
  if (worker.userId) {
    // Clock-ins cannot overlap, so only hours typed by hand can bring the day over 24 hours.
    const day = await TimeEntry.find({ companyId, userId: worker.userId, date: shift.date, deletedAt: null, _id: { $nin: [...typed.map((row) => row._id), ...(current ? [current._id] : [])] } }).select("_id hours shiftId").lean<Array<Pick<TimeEntryRow, "_id" | "hours" | "shiftId">>>();
    const byHand = (await shiftEntryIds(day)).size < day.length;
    if (byHand && exceedsDayLimit(day.reduce((sum, row) => sum + row.hours, 0), hours)) return fail(409, "time.dayLimit");
  }
  const account = worker.userId ? await User.findOne({ _id: worker.userId, companyId }).select("hourlyCostRate").lean<{ hourlyCostRate?: number | null } | null>() : null;
  const values = { projectId: shift.projectId, userId: worker.userId ?? null, employeeId: worker._id, date: shift.date, hours, note: shift.note ?? null };
  let id: ObjectIdT;
  try {
    if (current) {
      await TimeEntry.updateOne({ _id: current._id, companyId }, { $set: { ...values, updatedBy: by } }, { runValidators: true });
      id = current._id;
    } else {
      id = (await TimeEntry.create({ ...values, companyId, shiftId: shift._id, billable: true, costRateSnapshot: account?.hourlyCostRate ?? worker.hourlyCostRate ?? null, createdBy: by }))._id;
    }
  } catch (error) {
    // Sent twice at the same moment: the entry of the other request holds these hours.
    const other = (error as { code?: number } | null)?.code === 11000 ? await TimeEntry.findOne({ companyId, shiftId: shift._id, deletedAt: null }).select("_id").lean<{ _id: ObjectIdT } | null>() : null;
    if (!other) throw error;
    id = other._id;
  }
  if (typed.length) await TimeEntry.updateMany({ companyId, _id: { $in: typed.map((row) => row._id) } }, { $set: { deletedAt: new Date(), updatedBy: by } });
  await invalidateConstructionDashboard(companyId); // M08-D18: margin indicator (K17) costs change; never throws.
  const what = { projectId: String(shift.projectId), employeeId: String(worker._id), shiftId: String(shift._id), date: dateToDay(shift.date), hours: roundQty(hours) };
  await auditShiftEntry(actor, String(id), current ? "updated" : "created", what);
  for (const row of typed) await auditShiftEntry(actor, String(row._id), "deleted", { ...what, hours: row.hours, replacedByShift: true });
  emitActivityChanged({ userId: actor.userId, type: "created" });
  return { success: true, data: { _id: id } };
}

/** Takes the hours of a clock-in off its project (approval taken back). Nothing there: nothing to do. */
export async function removeShiftEntry(actor: ShiftActor, shiftId: ObjectIdT, entryId?: ObjectIdT | null): Promise<TimeEntryResult<{ removed: boolean }>> {
  const { companyId } = actor;
  const row = await TimeEntry.findOne({ companyId, deletedAt: null, $or: [{ shiftId }, ...(entryId ? [{ _id: entryId }] : [])] }).lean<TimeEntryRow | null>();
  if (!row) return { success: true, data: { removed: false } };
  const refused = await projectWriteFailure(companyId, row.projectId);
  if (refused) return refused;
  await TimeEntry.updateOne({ _id: row._id, companyId }, { $set: { deletedAt: new Date(), updatedBy: oid(actor.userId) } });
  await invalidateConstructionDashboard(companyId);
  await auditShiftEntry(actor, String(row._id), "deleted", { shiftId: String(shiftId), date: dateToDay(row.date), hours: roundQty(row.hours) });
  emitActivityChanged({ userId: actor.userId, type: "deleted" });
  return { success: true, data: { removed: true } };
}
