/**
 * Universal Planning spec (18 Dec 2026) §4.4 / §7: one booking can hold several people, a team and resources
 * (equipment, company vehicles, rooms…). People are saved as assignments (ProjectAssignment), resources as one
 * reservation event (CalendarEvent type "reservation"), all carrying the same batchId. The whole booking is checked
 * for conflicts BEFORE anything is written: either everything is saved, or nothing and a 409 lists the conflicts.
 *
 * A reference names what a move / edit / delete applies to: "assignment:<id>" (one person's block), "booking:<id>"
 * (one reservation / appointment) or "batch:<batchId>" (the whole booking).
 */
import { randomUUID } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CalendarEvent from "@/db/models/CalendarEvent";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import WorkshopResource from "@/db/models/WorkshopResource";
import { createAssignment, deleteAssignment, findAssignableUser, updateAssignment } from "@/db/repository/assignment";
import { recordAuditLog } from "@/db/repository/audit";
import { findPlanningConflicts } from "@/db/repository/planning-conflicts";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { teamMemberIds } from "@/db/repository/team";
import { zonedWallTimeToUtc } from "@/lib/calendar/view";
import { createI18nKey } from "@/lib/i18n/messages";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { assignmentIntervals, type PlanningConflict } from "@/lib/planning/conflicts";
import { addDays, dateToDay, daySpan } from "@/lib/planning/constants";
import type { CreateBookingInput, UpdateBookingInput } from "@/validators/planning-resources.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: { conflicts: PlanningConflict[] } };
export type BookingResult<T> = { success: true; data: T } | Failure;

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);
const toId = (value: string) => new mongoose.Types.ObjectId(value);
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const conflictFail = (conflicts: PlanningConflict[]): Failure => ({ success: false, status: 409, message: createI18nKey("planner.errors.conflict"), details: { conflicts } });

type AssignmentDoc = { _id: ObjectIdT; projectId: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date; startTime?: string | null; endTime?: string | null; intervention?: string; batchId?: string | null };
type ReservationDoc = { _id: ObjectIdT; title: string; type: string; start: Date; end: Date; resourceIds?: ObjectIdT[]; resourceId?: ObjectIdT | null; batchId?: string | null; projectId?: ObjectIdT | null; createdBy: ObjectIdT };

async function activeResources(companyId: ObjectIdT, ids: string[]): Promise<string[] | null> {
  const unique = [...new Set(ids)].filter(isId);
  if (unique.length === 0) return [];
  const found = await WorkshopResource.find({ _id: { $in: unique.map(toId) }, companyId, archivedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  return found.length === unique.length ? unique : null;
}

export async function createBooking(params: {
  companyId: ObjectIdT;
  actorId: string;
  input: CreateBookingInput;
  ipAddress?: string | null;
  locale: "en" | "fr";
}): Promise<BookingResult<{ batchId: string; assignmentIds: string[]; reservationId: string | null }>> {
  await ConnectDb();
  const { companyId, input } = params;
  const settings = (await loadCompanyPlanningContext(companyId)).planning;

  // People: the chosen ones plus the members of the chosen team.
  const team = input.teamId ? await teamMemberIds(companyId, [input.teamId]) : new Map<string, string[]>();
  if (input.teamId && !team.has(input.teamId)) return fail(400, "planner.errors.teamNotFound", "teamId");
  const userIds = [...new Set([...(input.userIds ?? []), ...(input.teamId ? (team.get(input.teamId) ?? []) : [])])];
  for (const userId of userIds) {
    if (!(await findAssignableUser(companyId, userId))) return fail(400, "planning.errors.userNotAssignable", "userIds");
  }
  const resourceIds = await activeResources(companyId, input.resourceIds ?? []);
  if (resourceIds === null) return fail(400, "garage.resources.errors.notFound", "resourceIds");
  let project: { _id: ObjectIdT; name: string; status: string } | null = null;
  if (input.projectId) {
    project = await Project.findOne({ _id: toId(input.projectId), companyId, deletedAt: null }).select("_id name status").lean<{ _id: ObjectIdT; name: string; status: string } | null>();
    if (!project) return fail(404, "planning.errors.projectNotFound", "projectId");
    if (project.status === "completed" || project.status === "cancelled") return fail(409, "planning.errors.projectClosed", "projectId");
  }

  const intervals = assignmentIntervals({ startDay: input.startDate, endDay: input.endDate, startTime: input.startTime, endTime: input.endTime }, settings);
  const conflicts = await findPlanningConflicts({ companyId, candidate: { intervals, userIds, resourceIds }, settings, locale: params.locale });
  if (conflicts.length) return conflictFail(conflicts);

  const batchId = randomUUID();
  const assignmentIds: string[] = [];
  for (const userId of userIds) {
    const result = await createAssignment({
      companyId,
      projectId: String(project!._id),
      actorId: params.actorId,
      input: {
        userId,
        startDate: input.startDate,
        endDate: input.endDate,
        startTime: input.startTime ?? null,
        endTime: input.endTime ?? null,
        departureTime: null,
        intervention: input.intervention ?? "",
        teamId: input.teamId ?? null,
        instructions: input.instructions ?? "",
      },
      ipAddress: params.ipAddress,
      batchId,
      locale: params.locale,
      skipConflictCheck: true,
    });
    if (!result.success) return result;
    assignmentIds.push(result.data.assignment._id);
  }

  let reservationId: string | null = null;
  if (resourceIds.length) {
    const actor = toId(params.actorId);
    const doc = (
      await CalendarEvent.create({
        companyId,
        title: input.intervention || project?.name || "—",
        description: input.instructions || null,
        type: "reservation",
        start: zonedWallTimeToUtc(input.startDate, input.startTime ?? settings.dayStart),
        end: zonedWallTimeToUtc(input.endDate, input.endTime ?? settings.dayEnd),
        allDay: false,
        projectId: project?._id ?? null,
        resourceIds: resourceIds.map(toId),
        resourceId: toId(resourceIds[0]),
        interventionType: input.intervention || null,
        batchId,
        createdBy: actor,
        updatedBy: actor,
      })
    ).toObject() as ReservationDoc;
    reservationId = String(doc._id);
    await recordAuditLog({
      entityType: "calendarEvent",
      entityId: reservationId,
      companyId: String(companyId),
      action: "created",
      performedBy: params.actorId,
      newValue: { type: "reservation", resourceIds, start: doc.start.toISOString(), end: doc.end.toISOString(), batchId },
      ipAddress: params.ipAddress,
    });
  }
  await invalidatePlanningCache(companyId);
  return { success: true, data: { batchId, assignmentIds, reservationId } };
}

/** The rows a reference points at (company-scoped). */
async function resolveRef(companyId: ObjectIdT, ref: string): Promise<{ assignments: AssignmentDoc[]; reservations: ReservationDoc[] } | null> {
  const [kind, id] = ref.split(":");
  const assignmentFields = "_id projectId userId startDate endDate startTime endTime intervention batchId";
  const eventFields = "_id title type start end resourceIds resourceId batchId projectId createdBy";
  if (kind === "assignment" && isId(id)) {
    const row = await ProjectAssignment.findOne({ _id: toId(id), companyId, deletedAt: null }).select(assignmentFields).lean<AssignmentDoc | null>();
    return row ? { assignments: [row], reservations: [] } : null;
  }
  if (kind === "booking" && isId(id)) {
    const row = await CalendarEvent.findOne({ _id: toId(id), companyId, deletedAt: null, type: "reservation" }).select(eventFields).lean<ReservationDoc | null>();
    return row ? { assignments: [], reservations: [row] } : null;
  }
  if (kind === "batch" && id && /^[0-9a-f-]{8,40}$/i.test(id)) {
    const [assignments, reservations] = await Promise.all([
      ProjectAssignment.find({ companyId, batchId: id, deletedAt: null }).select(assignmentFields).lean<AssignmentDoc[]>(),
      CalendarEvent.find({ companyId, batchId: id, deletedAt: null, type: "reservation" }).select(eventFields).lean<ReservationDoc[]>(),
    ]);
    return assignments.length || reservations.length ? { assignments, reservations } : null;
  }
  return null;
}

export async function updateBooking(params: {
  companyId: ObjectIdT;
  actorId: string;
  ref: string;
  input: UpdateBookingInput;
  ipAddress?: string | null;
  locale: "en" | "fr";
}): Promise<BookingResult<{ ref: string }>> {
  await ConnectDb();
  const { companyId, input } = params;
  const rows = await resolveRef(companyId, params.ref);
  if (!rows) return fail(404, "planning.errors.assignmentNotFound");
  const settings = (await loadCompanyPlanningContext(companyId)).planning;

  // Reference dates / hours: the first row; every row of the booking moves to the same days and hours.
  const first = rows.assignments[0];
  const reservation = rows.reservations[0];
  const currentStart = first ? dateToDay(first.startDate) : dateToDay(new Date(reservation.start));
  const currentEnd = first ? dateToDay(first.endDate) : dateToDay(new Date(reservation.end));
  const startDate = input.startDate ?? currentStart;
  // Moving the start keeps the length unless an end is given.
  const endDate = input.endDate ?? (input.startDate ? addDays(input.startDate, Math.max(0, daySpan(currentStart, currentEnd) - 1)) : currentEnd);
  if (endDate < startDate) return fail(400, "planner.validation.endBeforeStart", "endDate");
  const startTime = input.startTime !== undefined ? input.startTime ?? null : first ? first.startTime ?? null : null;
  const endTime = input.endTime !== undefined ? input.endTime ?? null : first ? first.endTime ?? null : null;

  const reassign = input.reassign ?? null;
  if (reassign) {
    if (!rows.assignments.some((row) => String(row.userId) === reassign.fromUserId)) return fail(404, "planning.errors.assignmentNotFound", "reassign");
    if (rows.assignments.some((row) => String(row.userId) === reassign.toUserId) && reassign.toUserId !== reassign.fromUserId) return fail(409, "planner.errors.alreadyInBooking", "reassign");
    if (!(await findAssignableUser(companyId, reassign.toUserId))) return fail(400, "planning.errors.userNotAssignable", "reassign");
  }
  const people = rows.assignments.map((row) => (reassign && String(row.userId) === reassign.fromUserId ? reassign.toUserId : String(row.userId)));
  const resources = input.resourceIds ?? [...new Set(rows.reservations.flatMap((row) => [...(row.resourceIds ?? []), ...(row.resourceId ? [row.resourceId] : [])]).map(String))];
  const checkedResources = await activeResources(companyId, resources);
  if (checkedResources === null) return fail(400, "garage.resources.errors.notFound", "resourceIds");

  const intervals = assignmentIntervals({ startDay: startDate, endDay: endDate, startTime, endTime }, settings);
  const conflicts = await findPlanningConflicts({
    companyId,
    candidate: { intervals, userIds: people, resourceIds: checkedResources },
    exclude: { assignmentIds: rows.assignments.map((row) => String(row._id)), eventIds: rows.reservations.map((row) => String(row._id)) },
    settings,
    locale: params.locale,
  });
  if (conflicts.length) return conflictFail(conflicts);

  for (const row of rows.assignments) {
    const projectId = String(row.projectId);
    if (reassign && String(row.userId) === reassign.fromUserId && reassign.toUserId !== reassign.fromUserId) {
      const removed = await deleteAssignment({ companyId, projectId, assignmentId: String(row._id), actorId: params.actorId, ipAddress: params.ipAddress, silent: false });
      if (!removed.success) return removed;
      const created = await createAssignment({
        companyId,
        projectId,
        actorId: params.actorId,
        input: { userId: reassign.toUserId, startDate, endDate, startTime, endTime, departureTime: null, intervention: input.intervention ?? row.intervention ?? "", instructions: input.instructions },
        ipAddress: params.ipAddress,
        batchId: row.batchId ?? null,
        locale: params.locale,
        skipConflictCheck: true,
      });
      if (!created.success) return created;
      continue;
    }
    const updated = await updateAssignment({
      companyId,
      projectId,
      assignmentId: String(row._id),
      actorId: params.actorId,
      input: { startDate, endDate, startTime, endTime, ...(input.intervention !== undefined ? { intervention: input.intervention } : {}), ...(input.instructions !== undefined ? { instructions: input.instructions } : {}) },
      ipAddress: params.ipAddress,
      locale: params.locale,
      skipConflictCheck: true,
    });
    if (!updated.success) return updated;
  }

  for (const row of rows.reservations) {
    const set: Record<string, unknown> = {
      start: zonedWallTimeToUtc(startDate, startTime ?? settings.dayStart),
      end: zonedWallTimeToUtc(endDate, endTime ?? settings.dayEnd),
      updatedBy: toId(params.actorId),
    };
    if (input.resourceIds !== undefined) {
      set.resourceIds = checkedResources.map(toId);
      set.resourceId = checkedResources[0] ? toId(checkedResources[0]) : null;
    }
    if (input.intervention !== undefined) {
      set.interventionType = input.intervention || null;
      if (input.intervention) set.title = input.intervention;
    }
    await CalendarEvent.updateOne({ _id: row._id, companyId, deletedAt: null }, { $set: set });
    await recordAuditLog({
      entityType: "calendarEvent",
      entityId: String(row._id),
      companyId: String(companyId),
      action: "updated",
      performedBy: params.actorId,
      oldValue: { start: new Date(row.start).toISOString(), end: new Date(row.end).toISOString(), resourceIds: (row.resourceIds ?? []).map(String) },
      newValue: { start: (set.start as Date).toISOString(), end: (set.end as Date).toISOString(), resourceIds: checkedResources },
      ipAddress: params.ipAddress,
    });
  }
  await invalidatePlanningCache(companyId);
  return { success: true, data: { ref: params.ref } };
}

export async function deleteBooking(params: { companyId: ObjectIdT; actorId: string; ref: string; ipAddress?: string | null }): Promise<BookingResult<{ ref: string }>> {
  await ConnectDb();
  const { companyId } = params;
  const rows = await resolveRef(companyId, params.ref);
  if (!rows) return fail(404, "planning.errors.assignmentNotFound");
  for (const row of rows.assignments) {
    const removed = await deleteAssignment({ companyId, projectId: String(row.projectId), assignmentId: String(row._id), actorId: params.actorId, ipAddress: params.ipAddress });
    if (!removed.success) return removed;
  }
  for (const row of rows.reservations) {
    await CalendarEvent.updateOne({ _id: row._id, companyId, deletedAt: null }, { $set: { deletedAt: new Date(), updatedBy: toId(params.actorId) } });
    await recordAuditLog({
      entityType: "calendarEvent",
      entityId: String(row._id),
      companyId: String(companyId),
      action: "deleted",
      performedBy: params.actorId,
      oldValue: { type: "reservation", title: row.title, start: new Date(row.start).toISOString() },
      ipAddress: params.ipAddress,
    });
  }
  await invalidatePlanningCache(companyId);
  return { success: true, data: { ref: params.ref } };
}
