/**
 * Client list 23 Dec 2026 §6: a cancelled project gives its people, vehicles and equipment back.
 *  - assignments and reservations that have not started: removed (audited, the people are told);
 *  - running ones: they end now, so the days already worked stay in the history; past ones are not touched;
 *  - vehicles / equipment assigned to the project: the open assignment is closed, its history is kept.
 * Idempotent: a second run finds nothing left. The project's tasks stay on the project. Completing a project releases
 * nothing (an administrator can reopen it).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CalendarEvent from "@/db/models/CalendarEvent";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import WorkshopResource from "@/db/models/WorkshopResource";
import { deleteAssignment, endAssignment } from "@/db/repository/assignment";
import { recordAuditLog } from "@/db/repository/audit";
import { reservingEventFilter } from "@/db/repository/planning-conflicts";
import { businessToday } from "@/lib/calendar/view";
import { assignFleetResource } from "@/lib/fleet/assignments";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { dayToDate } from "@/lib/planning/constants";

type ObjectIdT = mongoose.Types.ObjectId;

export type PlanningRelease = { assignmentsRemoved: number; assignmentsEnded: number; bookingsRemoved: number; bookingsEnded: number; resourcesFreed: number };

export async function releaseProjectPlanning(params: { companyId: ObjectIdT; projectId: ObjectIdT; actorId: string; ipAddress?: string | null; now?: Date }): Promise<PlanningRelease> {
  await ConnectDb();
  const { companyId, projectId, actorId } = params;
  const ipAddress = params.ipAddress ?? null;
  const now = params.now ?? new Date();
  const today = businessToday(now);
  const released: PlanningRelease = { assignmentsRemoved: 0, assignmentsEnded: 0, bookingsRemoved: 0, bookingsEnded: 0, resourcesFreed: 0 };

  const assignments = await ProjectAssignment.find({ companyId, projectId, deletedAt: null, endDate: { $gte: dayToDate(today) } })
    .select("_id startDate")
    .lean<Array<{ _id: ObjectIdT; startDate: Date }>>();
  for (const row of assignments) {
    const target = { companyId, projectId: String(projectId), assignmentId: String(row._id), actorId, ipAddress };
    if (new Date(row.startDate).getTime() > dayToDate(today).getTime()) {
      if ((await deleteAssignment(target)).success) released.assignmentsRemoved += 1;
    } else if (await endAssignment({ ...target, day: today })) released.assignmentsEnded += 1;
  }

  const bookings = await CalendarEvent.find({ companyId, projectId, deletedAt: null, end: { $gt: now }, ...reservingEventFilter() })
    .select("_id type title start end allDay")
    .lean<Array<{ _id: ObjectIdT; type: string; title: string; start: Date; end: Date; allDay?: boolean }>>();
  for (const row of bookings) {
    const started = new Date(row.start).getTime() <= now.getTime();
    // An all-day event covers whole days: a running one keeps today.
    const end = row.allDay ? dayToDate(today) : now;
    if (started && new Date(row.end).getTime() <= end.getTime()) continue;
    const set = started ? { end } : { deletedAt: now };
    const result = await CalendarEvent.updateOne({ _id: row._id, companyId, deletedAt: null }, { $set: { ...set, updatedBy: new mongoose.Types.ObjectId(actorId) } });
    if (result.modifiedCount !== 1) continue;
    if (started) released.bookingsEnded += 1;
    else released.bookingsRemoved += 1;
    await recordAuditLog({
      entityType: "calendarEvent",
      entityId: String(row._id),
      companyId: String(companyId),
      action: started ? "updated" : "deleted",
      performedBy: actorId,
      oldValue: { type: row.type, title: row.title, start: new Date(row.start).toISOString(), end: new Date(row.end).toISOString() },
      ...(started ? { newValue: { end: end.toISOString() } } : {}),
      ipAddress,
    });
  }

  const resources = await WorkshopResource.find({ companyId, "currentAssignment.projectId": projectId }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  for (const row of resources) {
    const freed = await assignFleetResource({ companyId, resourceId: String(row._id), target: "none", actorId, ipAddress });
    if (freed.success) released.resourcesFreed += 1;
  }

  if (Object.values(released).some((count) => count > 0)) {
    await recordAuditLog({
      entityType: "project",
      entityId: String(projectId),
      companyId: String(companyId),
      action: "updated",
      fieldName: "planningRelease",
      performedBy: actorId,
      newValue: released,
      ipAddress,
    });
    await invalidatePlanningCache(companyId);
  }
  return released;
}
