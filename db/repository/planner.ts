/**
 * Universal Planning spec (18 Dec 2026): loads one planner range for buildBoard() (lib/planning/board.ts). Every query
 * starts with { companyId } and a date-overlap condition, with projections only. No money leaves this module.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Employee from "@/db/models/Employee";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import Vehicle from "@/db/models/Vehicle";
import { reservingEventFilter } from "@/db/repository/planning-conflicts";
import { plannableUserFilter, workItemProgressOf } from "@/db/repository/planning";
import { projectProgress } from "@/lib/planning/build-planning";
import { listTeams } from "@/db/repository/team";
import { listWorkshopResources } from "@/db/repository/workshop";
import { expandOccurrences } from "@/lib/calendar/recurrence";
import { addDays, businessToday, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { buildBoard, projectColor, type BoardInput, type BoardResult } from "@/lib/planning/board";
import { dateToDay, dayToDate, PLANNING_ACTIVE_STATUSES } from "@/lib/planning/constants";
import type { WorkingTime } from "@/lib/planning/resources";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

type ObjectIdT = mongoose.Types.ObjectId;
const toId = (value: string) => new mongoose.Types.ObjectId(value);
const HOUR = 60 * 60 * 1000;

type ProjectDoc = {
  _id: ObjectIdT;
  number: string;
  name: string;
  supervisorId?: ObjectIdT | null;
  status: string;
  workflowStep?: string | null;
  clientId?: ObjectIdT | null;
  siteAddress?: { city?: string | null } | null;
  startDate?: Date | null;
  endDate?: Date | null;
  vehicleId?: ObjectIdT | null;
  vehicleSnapshot?: { plate?: string | null; make?: string | null; model?: string | null } | null;
  cancelledAt?: Date | null;
  repairOrder?: { arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null; resourceId?: ObjectIdT | null } | null;
};

const vehicleLabel = (row: { make?: string | null; model?: string | null; plate?: string | null }) =>
  [row.make, row.model].filter(Boolean).join(" ") || row.plate || "";

export async function loadPlanningBoard(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  from: string;
  to: string;
  viewer: { userId: string; canSeeTeamAbsences: boolean };
  settings: WorkingTime;
}): Promise<BoardResult> {
  await ConnectDb();
  const { companyId, from, to } = params;
  const windowStart = zonedWallTimeToUtc(from, "00:00");
  const windowEnd = zonedWallTimeToUtc(addDays(to, 1), "00:00");

  const [users, teams, resources, assignments, bookings, absences, internalRows, activeProjects, orders, assignable] = await Promise.all([
    User.find(plannableUserFilter(companyId))
      .select("_id name jobTitle departmentKey")
      .sort({ name: 1, _id: 1 })
      .limit(1000)
      .lean<Array<{ _id: ObjectIdT; name: string; jobTitle?: string | null; departmentKey?: string | null }>>(),
    listTeams({ companyId }),
    listWorkshopResources({ companyId }),
    ProjectAssignment.find({ companyId, deletedAt: null, startDate: { $lte: dayToDate(to) }, endDate: { $gte: dayToDate(from) } })
      .select("_id projectId userId startDate endDate startTime endTime intervention teamId batchId")
      .limit(5000)
      .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date; startTime?: string | null; endTime?: string | null; intervention?: string; teamId?: ObjectIdT | null; batchId?: string | null }>>(),
    CalendarEvent.find({ companyId, deletedAt: null, start: { $lt: windowEnd }, end: { $gte: new Date(windowStart.getTime() - 24 * HOUR) }, ...reservingEventFilter() })
      .select("_id title type start end allDay attendeeUserIds resourceId resourceIds vehicleId projectId clientId interventionType departmentKey batchId")
      .limit(3000)
      .lean<
        Array<{
          _id: ObjectIdT;
          title: string;
          type: string;
          start: Date;
          end: Date;
          allDay?: boolean;
          attendeeUserIds?: ObjectIdT[];
          resourceId?: ObjectIdT | null;
          resourceIds?: ObjectIdT[];
          vehicleId?: ObjectIdT | null;
          projectId?: ObjectIdT | null;
          clientId?: ObjectIdT | null;
          interventionType?: string | null;
          departmentKey?: string | null;
          batchId?: string | null;
        }>
      >(),
    AbsenceRequest.find({ companyId, userId: { $ne: null }, status: { $in: ["pending", "approved"] }, startDate: { $lte: dayToDate(to) }, endDate: { $gte: dayToDate(from) } })
      .select("_id userId type status startDate endDate halfDayStart halfDayEnd")
      .limit(3000)
      .lean<Array<{ _id: ObjectIdT; userId: ObjectIdT; type: string; status: "pending" | "approved"; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>(),
    CalendarEvent.find({
      companyId,
      deletedAt: null,
      scope: "internal",
      blocksAvailability: true,
      start: { $lt: windowEnd },
      $or: [{ end: { $gte: new Date(windowStart.getTime() - 24 * HOUR) } }, { "recurrence.frequency": { $type: "string" } }],
    })
      .select("_id title start end allDay attendeeUserIds teamIds allStaff recurrence")
      .limit(1000)
      .lean<
        Array<{
          _id: ObjectIdT;
          title: string;
          start: Date;
          end: Date;
          allDay?: boolean;
          attendeeUserIds?: ObjectIdT[];
          teamIds?: ObjectIdT[];
          allStaff?: boolean;
          recurrence?: { frequency: "daily" | "weekly" | "monthly" | "yearly"; interval?: number; until?: Date | null } | null;
        }>
      >(),
    // Projects running in the range: rows of the project grouping even before anyone is planned on them.
    Project.find({
      companyId,
      deletedAt: null,
      status: { $in: [...PLANNING_ACTIVE_STATUSES] },
      $and: [{ $or: [{ startDate: null }, { startDate: { $lte: dayToDate(to) } }] }, { $or: [{ endDate: null }, { endDate: { $gte: dayToDate(from) } }] }],
    })
      .select("_id")
      .limit(300)
      .lean<Array<{ _id: ObjectIdT }>>(),
    // Repair orders parked on a resource during the range.
    Project.find({
      companyId,
      deletedAt: null,
      status: { $in: ["draft", "planned", "in_progress", "on_hold"] },
      "repairOrder.resourceId": { $type: "objectId" },
      "repairOrder.arrivalAt": { $ne: null, $lt: windowEnd },
      $or: [
        { "repairOrder.expectedCompletionAt": { $gte: windowStart } },
        { "repairOrder.expectedCompletionAt": null, "repairOrder.pickupAt": { $gte: windowStart } },
        { "repairOrder.expectedCompletionAt": null, "repairOrder.pickupAt": null, "repairOrder.arrivalAt": { $gte: new Date(windowStart.getTime() - HOUR) } },
      ],
    })
      .select("_id")
      .limit(500)
      .lean<Array<{ _id: ObjectIdT }>>(),
    // Client list 23 Dec 2026 §6: every project that can be planned, whatever its dates or the displayed period: a
    // project created by hand starts as « Prospect » and was in neither the filter nor the booking dialog.
    Project.find({ companyId, deletedAt: null, status: { $nin: ["completed", "cancelled"] } })
      .select("_id number name")
      .sort({ createdAt: -1, _id: -1 })
      .limit(1000)
      .lean<Array<{ _id: ObjectIdT; number: string; name: string }>>(),
  ]);

  const projectIds = new Set<string>([
    ...activeProjects.map((row) => String(row._id)),
    ...orders.map((row) => String(row._id)),
    ...assignments.map((row) => String(row.projectId)),
    ...bookings.filter((row) => row.projectId).map((row) => String(row.projectId)),
  ]);
  const projects = projectIds.size
    ? await Project.find({ _id: { $in: [...projectIds].map(toId) }, companyId, deletedAt: null })
        .select("_id number name status workflowStep clientId siteAddress.city startDate endDate supervisorId vehicleId vehicleSnapshot repairOrder cancelledAt")
        .lean<ProjectDoc[]>()
    : [];
  const liveProjects = new Set(projects.map((row) => String(row._id)));
  // Client list 23 Dec 2026 §6: a cancelled project keeps what was done until that moment and holds nothing after it.
  const cancelledAt = new Map(projects.filter((row) => row.status === "cancelled").map((row) => [String(row._id), row.cancelledAt ? new Date(row.cancelledAt) : new Date()]));
  const keptAssignments = assignments.flatMap((row) => {
    const at = cancelledAt.get(String(row.projectId));
    if (!at) return [row];
    const lastDay = dayToDate(businessToday(at));
    if (new Date(row.startDate).getTime() > lastDay.getTime()) return [];
    return [new Date(row.endDate).getTime() > lastDay.getTime() ? { ...row, endDate: lastDay } : row];
  });
  const keptBookings = bookings.flatMap((row) => {
    const at = row.projectId ? cancelledAt.get(String(row.projectId)) : undefined;
    if (!at) return [row];
    if (new Date(row.start).getTime() > at.getTime()) return [];
    return [new Date(row.end).getTime() > at.getTime() ? { ...row, end: row.allDay ? dayToDate(businessToday(at)) : at } : row];
  });

  const clientIds = [...new Set([...projects.map((row) => row.clientId), ...bookings.map((row) => row.clientId)].filter(Boolean).map(String))];
  const vehicleIds = [...new Set([...projects.map((row) => row.vehicleId), ...bookings.map((row) => row.vehicleId)].filter(Boolean).map(String))];
  const [clients, vehicles, progressRows] = await Promise.all([
    clientIds.length
      ? Client.find(scopedFilter(params.scope, "user", { _id: { $in: clientIds.map(toId) } }))
          .select("_id companyName fullName")
          .lean<Array<{ _id: ObjectIdT; companyName?: string | null; fullName?: string | null }>>()
      : [],
    vehicleIds.length
      ? Vehicle.find({ _id: { $in: vehicleIds.map(toId) }, companyId }).select("_id plate make model clientId").lean<Array<{ _id: ObjectIdT; plate: string; make?: string | null; model?: string | null; clientId?: ObjectIdT | null }>>()
      : [],
    // Spec §4 / P01: the project row keeps its progress (average of the work items, no amounts).
    projects.length ? workItemProgressOf(companyId, projects.map((row) => row._id)) : [],
  ]);
  // The person's own week and last day (HR file): a day off or after a departure is never shown as available.
  const files = new Map(
    (await Employee.find({ companyId, userId: { $in: users.map((row) => row._id) }, $or: [{ "schedule.0": { $exists: true } }, { leftAt: { $ne: null } }] }).select("userId schedule.day leftAt").lean<Array<{ userId: ObjectIdT; schedule?: Array<{ day: number }> | null; leftAt?: Date | null }>>()).map((row) => [String(row.userId), row])
  );
  const progressOf = new Map(progressRows.map((row) => [row.projectId, row]));
  const clientName = new Map(clients.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  const vehicleById = new Map(vehicles.map((row) => [String(row._id), row]));

  // Internal events: participants resolved (attendees, team members, all staff), repeats expanded.
  const memberIdsOfTeam = new Map(teams.map((team) => [team._id, [...new Set([...(team.leaderUserId ? [team.leaderUserId] : []), ...team.memberUserIds])]]));
  const everyone = users.map((row) => String(row._id));
  const internal: BoardInput["internal"] = [];
  for (const row of internalRows) {
    const userIds = row.allStaff
      ? everyone
      : [...new Set([...(row.attendeeUserIds ?? []).map(String), ...(row.teamIds ?? []).flatMap((id) => memberIdsOfTeam.get(String(id)) ?? [])])];
    if (userIds.length === 0) continue;
    for (const occurrence of expandOccurrences({ start: new Date(row.start), end: new Date(row.end), allDay: Boolean(row.allDay), recurrence: row.recurrence ?? null }, windowStart, windowEnd)) {
      internal.push({ id: String(row._id), title: row.title, start: occurrence.start, end: occurrence.end, allDay: Boolean(row.allDay), userIds });
    }
  }

  const projectRows = projects.map((row) => ({
    id: String(row._id),
    number: row.number,
    name: row.name,
    clientName: row.clientId ? clientName.get(String(row.clientId)) || null : null,
    siteCity: row.siteAddress?.city ?? null,
    status: row.status,
    workflowStep: row.workflowStep ?? null,
    supervisorId: row.supervisorId ? String(row.supervisorId) : null,
    startDate: row.startDate ? dateToDay(row.startDate) : null,
    endDate: row.endDate ? dateToDay(row.endDate) : null,
    progress: projectProgress(progressOf.get(String(row._id)), false),
    color: projectColor(String(row._id)),
  }));
  const projectById = new Map(projects.map((row) => [String(row._id), row]));
  const vehicleRows = vehicles.map((row) => ({ id: String(row._id), label: vehicleLabel(row), plate: row.plate, clientName: row.clientId ? clientName.get(String(row.clientId)) || null : null }));

  return buildBoard({
    from,
    to,
    settings: params.settings,
    viewer: params.viewer,
    people: users.map((row) => ({
      id: String(row._id),
      name: row.name,
      jobTitle: row.jobTitle ?? null,
      departmentKey: row.departmentKey ?? null,
      workingDays: files.get(String(row._id))?.schedule?.length ? files.get(String(row._id))!.schedule!.map((item) => item.day) : null,
      lastDay: files.get(String(row._id))?.leftAt ? dateToDay(files.get(String(row._id))!.leftAt as Date) : null,
      teamIds: teams.filter((team) => team.memberUserIds.includes(String(row._id)) || team.leaderUserId === String(row._id)).map((team) => team._id),
    })),
    teams: teams.map((team) => ({ id: team._id, name: team.name, color: team.color, memberIds: memberIdsOfTeam.get(team._id) ?? [], departmentKey: team.departmentKey })),
    resources: resources.map((row) => ({ id: row._id, name: row.name, kind: row.kind, reference: row.reference ?? null, departmentKey: row.departmentKey ?? null, status: row.status, assignedUserIds: row.assignedUserIds ?? [] })),
    projects: projectRows,
    vehicles: vehicleRows,
    assignments: keptAssignments
      .filter((row) => liveProjects.has(String(row.projectId)))
      .map((row) => ({
        id: String(row._id),
        projectId: String(row.projectId),
        userId: String(row.userId),
        startDay: dateToDay(row.startDate),
        endDay: dateToDay(row.endDate),
        startTime: row.startTime ?? null,
        endTime: row.endTime ?? null,
        intervention: row.intervention ?? "",
        teamId: row.teamId ? String(row.teamId) : null,
        batchId: row.batchId ?? null,
      })),
    bookings: keptBookings.map((row) => {
      const resourceIds = [...new Set([...(row.resourceIds ?? []), ...(row.resourceId ? [row.resourceId] : [])].map(String))];
      return {
        id: String(row._id),
        title: row.title,
        type: row.type,
        start: new Date(row.start),
        end: new Date(row.end),
        allDay: Boolean(row.allDay),
        attendeeIds: [...new Set((row.attendeeUserIds ?? []).map(String))],
        resourceIds,
        vehicleId: row.vehicleId ? String(row.vehicleId) : null,
        projectId: row.projectId && liveProjects.has(String(row.projectId)) ? String(row.projectId) : null,
        clientName: row.clientId ? clientName.get(String(row.clientId)) || null : null,
        intervention: row.interventionType ?? null,
        departmentKey: row.departmentKey ?? null,
        batchId: row.batchId ?? null,
      };
    }),
    repairOrders: orders.flatMap((order) => {
      const row = projectById.get(String(order._id));
      const ro = row?.repairOrder;
      if (!row || !ro?.arrivalAt || !ro.resourceId) return [];
      const end = ro.expectedCompletionAt ?? ro.pickupAt ?? new Date(new Date(ro.arrivalAt).getTime() + HOUR);
      const vehicle = row.vehicleId ? vehicleById.get(String(row.vehicleId)) : null;
      const label = vehicle ? vehicleLabel(vehicle) : row.vehicleSnapshot ? vehicleLabel(row.vehicleSnapshot) : "";
      return [
        {
          projectId: String(row._id),
          resourceId: String(ro.resourceId),
          arrivalAt: new Date(ro.arrivalAt),
          end: new Date(end),
          vehicleId: row.vehicleId ? String(row.vehicleId) : null,
          workflowStep: row.workflowStep ?? null,
          title: label || row.name,
          task: label ? row.name : row.number,
        },
      ];
    }),
    absences: absences.map((row) => ({
      id: String(row._id),
      userId: String(row.userId),
      type: row.type,
      status: row.status,
      startDay: dateToDay(row.startDate),
      endDay: dateToDay(row.endDate),
      halfDayStart: Boolean(row.halfDayStart),
      halfDayEnd: Boolean(row.halfDayEnd),
    })),
    internal,
    assignableProjects: assignable.map((row) => ({ id: String(row._id), number: row.number, name: row.name })),
  });
}
