/**
 * Universal Planning spec (18 Dec 2026) §4.5 / §7.1 / P05: double bookings are REFUSED on the server. Loads what
 * already occupies the people, resources and customer vehicles of a booking and returns the overlaps (pure rules in
 * lib/planning/conflicts.ts). Used by assignments, planner bookings, garage appointments and the preflight
 * GET /api/planning/conflicts, so the dialog shows exactly what the save would refuse.
 *
 * What reserves:
 * - a person: their assignments (hours per day), the bookings they attend (events with a resource, a customer vehicle,
 *   a planner batch or of type reservation), their approved absences and the internal events that block availability
 *   (as attendee, through a team, or all staff), and every day after their last day in the company (HR file);
 * - a resource (lift, bay, machine, vehicle of the company…): the bookings that use it and the repair orders parked on
 *   it from arrival to expected completion, except while waiting for parts / insurance or once ready;
 * - a customer vehicle: the bookings that carry it.
 * Ordinary appointments (no resource, no vehicle) and pending absences never block. A repair order never reserves its
 * mechanics by itself: only their assignments and bookings do.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import CalendarEvent from "@/db/models/CalendarEvent";
import Employee from "@/db/models/Employee";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import Team from "@/db/models/Team";
import User from "@/db/models/User";
import Vehicle from "@/db/models/Vehicle";
import WorkshopResource from "@/db/models/WorkshopResource";
import { FLEET_UNAVAILABLE_STATUSES } from "@/lib/fleet/constants";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { expandOccurrences } from "@/lib/calendar/recurrence";
import { addDays, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { translate } from "@/lib/i18n/messages";
import {
  absenceIntervals,
  assignmentIntervals,
  conflictsOf,
  intervalBounds,
  REPAIR_STEPS_NOT_RESERVING,
  type BusyEntry,
  type ConflictCandidate,
  type Interval,
  type PlanningConflict,
} from "@/lib/planning/conflicts";
import { dateToDay } from "@/lib/planning/constants";
import type { WorkingTime } from "@/lib/planning/resources";

type ObjectIdT = mongoose.Types.ObjectId;
const isId = (value: unknown): value is string => typeof value === "string" && mongoose.Types.ObjectId.isValid(value) && /^[0-9a-fA-F]{24}$/.test(value);
const toId = (value: string | ObjectIdT) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the save replaces (its own rows never conflict with it). */
export type ConflictExclusions = { assignmentIds?: string[]; eventIds?: string[]; batchId?: string | null; repairOrderProjectId?: string | null };


/** An event's interval: an all-day event covers its Luxembourg days completely. */
export function eventInterval(event: { start: Date; end: Date; allDay?: boolean | null }): Interval {
  if (!event.allDay) return { start: new Date(event.start), end: new Date(event.end) };
  const first = new Date(event.start).toISOString().slice(0, 10);
  const last = new Date(event.end).toISOString().slice(0, 10);
  return { start: zonedWallTimeToUtc(first, "00:00"), end: zonedWallTimeToUtc(addDays(last < first ? first : last, 1), "00:00") };
}

/** Events that reserve their people / resources / vehicle (planner bookings, workshop appointments, reservations). */
export function reservingEventFilter(): Record<string, unknown> {
  return {
    scope: { $ne: "internal" },
    $or: [
      { type: "reservation" },
      { "resourceIds.0": { $exists: true } },
      { resourceId: { $type: "objectId" } },
      { vehicleId: { $type: "objectId" } },
      { batchId: { $type: "string" } },
    ],
  };
}

type EventDoc = {
  _id: ObjectIdT;
  title: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  attendeeUserIds?: ObjectIdT[];
  resourceId?: ObjectIdT | null;
  resourceIds?: ObjectIdT[];
  vehicleId?: ObjectIdT | null;
  projectId?: ObjectIdT | null;
  batchId?: string | null;
  teamIds?: ObjectIdT[];
  allStaff?: boolean;
  recurrence?: { frequency: "daily" | "weekly" | "monthly" | "yearly"; interval?: number; until?: Date | null } | null;
};

/**
 * Busy entries of the given people / resources / vehicles inside the window. `locale` names the masked absence
 * ("Unavailable": the reason or type of an absence never appears in a conflict message, A04).
 */
export async function loadBusyEntries(params: {
  companyId: ObjectIdT;
  window: Interval;
  userIds: string[];
  resourceIds: string[];
  vehicleIds: string[];
  exclude?: ConflictExclusions;
  settings: WorkingTime;
  locale: "en" | "fr";
}): Promise<BusyEntry[]> {
  await ConnectDb();
  const { companyId, window, settings } = params;
  const exclude = params.exclude ?? {};
  const userIds = [...new Set(params.userIds.filter(isId))];
  const resourceIds = [...new Set(params.resourceIds.filter(isId))];
  const vehicleIds = [...new Set(params.vehicleIds.filter(isId))];
  const userOids = userIds.map(toId);
  const resourceOids = resourceIds.map(toId);
  const vehicleOids = vehicleIds.map(toId);
  const fromDay = addDays(window.start.toISOString().slice(0, 10), -1);
  const toDay = addDays(window.end.toISOString().slice(0, 10), 1);
  const entries: BusyEntry[] = [];
  const unavailable = translate(params.locale, "agenda.items.unavailable");

  const eventExclusion: Record<string, unknown>[] = [];
  const excludedEvents = (exclude.eventIds ?? []).filter(isId).map(toId);
  if (excludedEvents.length) eventExclusion.push({ _id: { $nin: excludedEvents } });
  if (exclude.batchId) eventExclusion.push({ batchId: { $ne: exclude.batchId } });

  const [assignments, events, absences, teams] = await Promise.all([
    userOids.length
      ? ProjectAssignment.find({
          companyId,
          deletedAt: null,
          userId: { $in: userOids },
          startDate: { $lte: new Date(`${toDay}T00:00:00.000Z`) },
          endDate: { $gte: new Date(`${fromDay}T00:00:00.000Z`) },
          ...((exclude.assignmentIds ?? []).filter(isId).length ? { _id: { $nin: (exclude.assignmentIds ?? []).filter(isId).map(toId) } } : {}),
          ...(exclude.batchId ? { batchId: { $ne: exclude.batchId } } : {}),
        })
          .select("_id projectId userId startDate endDate startTime endTime")
          .limit(2000)
          .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date; startTime?: string | null; endTime?: string | null }>>()
      : [],
    userOids.length || resourceOids.length || vehicleOids.length
      ? CalendarEvent.find({
          companyId,
          deletedAt: null,
          start: { $lt: new Date(window.end.getTime() + DAY_MS) },
          end: { $gte: new Date(window.start.getTime() - DAY_MS) },
          $and: [
            reservingEventFilter(),
            {
              $or: [
                ...(userOids.length ? [{ attendeeUserIds: { $in: userOids } }] : []),
                ...(resourceOids.length ? [{ resourceIds: { $in: resourceOids } }, { resourceId: { $in: resourceOids } }] : []),
                ...(vehicleOids.length ? [{ vehicleId: { $in: vehicleOids } }] : []),
              ],
            },
            ...eventExclusion,
          ],
        })
          .select("_id title start end allDay attendeeUserIds resourceId resourceIds vehicleId batchId projectId")
          .limit(2000)
          .lean<EventDoc[]>()
      : [],
    userOids.length
      ? AbsenceRequest.find({
          companyId,
          status: "approved",
          userId: { $in: userOids },
          startDate: { $lte: new Date(`${toDay}T00:00:00.000Z`) },
          endDate: { $gte: new Date(`${fromDay}T00:00:00.000Z`) },
        })
          .select("_id userId startDate endDate halfDayStart halfDayEnd")
          .limit(1000)
          .lean<Array<{ _id: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>()
      : [],
    userOids.length
      ? Team.find({ companyId, archivedAt: null, $or: [{ memberUserIds: { $in: userOids } }, { leaderUserId: { $in: userOids } }] })
          .select("_id memberUserIds leaderUserId")
          .lean<Array<{ _id: ObjectIdT; memberUserIds?: ObjectIdT[]; leaderUserId?: ObjectIdT | null }>>()
      : [],
  ]);

  // Assignments: project names as labels. A cancelled project holds nobody and nothing (client list 23 Dec 2026 §6).
  const projectNames = new Map<string, string>();
  const cancelled = new Set<string>();
  const projectIds = [...new Set([...assignments.map((row) => row.projectId), ...events.map((row) => row.projectId)].filter(Boolean).map(String))];
  if (projectIds.length) {
    const projects = await Project.find({ _id: { $in: projectIds.map(toId) }, companyId })
      .select("_id name status")
      .lean<Array<{ _id: ObjectIdT; name: string; status?: string }>>();
    for (const project of projects) {
      projectNames.set(String(project._id), project.name);
      if (project.status === "cancelled") cancelled.add(String(project._id));
    }
  }
  for (const row of assignments) {
    if (cancelled.has(String(row.projectId))) continue;
    for (const interval of assignmentIntervals({ startDay: dateToDay(row.startDate), endDay: dateToDay(row.endDate), startTime: row.startTime, endTime: row.endTime }, settings)) {
      entries.push({ ...interval, resourceType: "person", resourceId: String(row.userId), source: "assignment", sourceId: String(row._id), label: projectNames.get(String(row.projectId)) ?? "" });
    }
  }

  const wanted = { users: new Set(userIds), resources: new Set(resourceIds), vehicles: new Set(vehicleIds) };
  for (const event of events) {
    if (event.projectId && cancelled.has(String(event.projectId))) continue;
    const interval = eventInterval(event);
    const base = { ...interval, source: "booking" as const, sourceId: String(event._id), label: event.title };
    for (const id of new Set((event.attendeeUserIds ?? []).map(String))) if (wanted.users.has(id)) entries.push({ ...base, resourceType: "person", resourceId: id });
    for (const id of new Set([...(event.resourceIds ?? []), ...(event.resourceId ? [event.resourceId] : [])].map(String))) {
      if (wanted.resources.has(id)) entries.push({ ...base, resourceType: "resource", resourceId: id });
    }
    if (event.vehicleId && wanted.vehicles.has(String(event.vehicleId))) entries.push({ ...base, resourceType: "vehicle", resourceId: String(event.vehicleId) });
  }

  for (const absence of absences) {
    for (const interval of absenceIntervals(
      { startDay: dateToDay(absence.startDate), endDay: dateToDay(absence.endDate), halfDayStart: absence.halfDayStart, halfDayEnd: absence.halfDayEnd },
      settings
    )) {
      entries.push({ start: interval.start, end: interval.end, resourceType: "person", resourceId: String(absence.userId), source: "absence", sourceId: String(absence._id), label: unavailable });
    }
  }

  // Someone who is leaving cannot be booked after their last day (« Départ » in the HR file).
  if (userOids.length) {
    const leavers = await Employee.find({ companyId, userId: { $in: userOids }, leftAt: { $lte: new Date(`${toDay}T00:00:00.000Z`) } }).select("_id userId leftAt").lean<Array<{ _id: ObjectIdT; userId: ObjectIdT; leftAt: Date }>>();
    for (const person of leavers) {
      const start = zonedWallTimeToUtc(addDays(dateToDay(person.leftAt), 1), "00:00");
      const end = zonedWallTimeToUtc(addDays(toDay, 1), "00:00");
      if (start < end) entries.push({ start, end, resourceType: "person", resourceId: String(person.userId), source: "absence", sourceId: String(person._id), label: translate(params.locale, "planner.cells.left") });
    }
  }

  // Internal events that block availability: attendee, one of the person's teams, or all staff.
  if (userOids.length) {
    const teamIdsOf = new Map<string, string[]>();
    for (const team of teams) {
      for (const member of new Set([...(team.memberUserIds ?? []), ...(team.leaderUserId ? [team.leaderUserId] : [])].map(String))) {
        teamIdsOf.set(member, [...(teamIdsOf.get(member) ?? []), String(team._id)]);
      }
    }
    const internal = await CalendarEvent.find({
      companyId,
      deletedAt: null,
      scope: "internal",
      blocksAvailability: true,
      start: { $lt: new Date(window.end.getTime() + DAY_MS) },
      $and: [
        { $or: [{ end: { $gte: new Date(window.start.getTime() - DAY_MS) } }, { "recurrence.frequency": { $type: "string" } }] },
        { $or: [{ attendeeUserIds: { $in: userOids } }, { allStaff: true }, ...(teams.length ? [{ teamIds: { $in: teams.map((team) => team._id) } }] : [])] },
        ...(excludedEvents.length ? [{ _id: { $nin: excludedEvents } }] : []),
      ],
    })
      .select("_id title start end allDay attendeeUserIds teamIds allStaff recurrence")
      .limit(1000)
      .lean<EventDoc[]>();
    for (const event of internal) {
      const occurrences = expandOccurrences(
        { start: new Date(event.start), end: new Date(event.end), allDay: Boolean(event.allDay), recurrence: event.recurrence ?? null },
        new Date(window.start.getTime() - DAY_MS),
        new Date(window.end.getTime() + DAY_MS)
      );
      const attendees = new Set((event.attendeeUserIds ?? []).map(String));
      const eventTeams = new Set((event.teamIds ?? []).map(String));
      for (const userId of userIds) {
        const concerned = event.allStaff || attendees.has(userId) || (teamIdsOf.get(userId) ?? []).some((id) => eventTeams.has(id));
        if (!concerned) continue;
        for (const occurrence of occurrences) {
          const interval = eventInterval({ start: occurrence.start, end: occurrence.end, allDay: event.allDay });
          entries.push({ ...interval, resourceType: "person", resourceId: userId, source: "internal_event", sourceId: String(event._id), label: event.title });
        }
      }
    }
  }

  // Repair orders parked on a resource (not while waiting for parts / insurance, nor once ready).
  if (resourceOids.length) {
    const orders = await Project.find({
      companyId,
      deletedAt: null,
      status: { $in: ["draft", "planned", "in_progress", "on_hold"] },
      workflowStep: { $nin: [...REPAIR_STEPS_NOT_RESERVING] },
      "repairOrder.resourceId": { $in: resourceOids },
      "repairOrder.arrivalAt": { $ne: null, $lt: window.end },
      ...(isId(exclude.repairOrderProjectId) ? { _id: { $ne: toId(exclude.repairOrderProjectId) } } : {}),
    })
      .select("_id number name repairOrder vehicleSnapshot.plate")
      .limit(500)
      .lean<Array<{ _id: ObjectIdT; number: string; name: string; vehicleSnapshot?: { plate?: string | null } | null; repairOrder?: { arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null; resourceId?: ObjectIdT | null } | null }>>();
    for (const order of orders) {
      const ro = order.repairOrder;
      if (!ro?.arrivalAt || !ro.resourceId) continue;
      const end = ro.expectedCompletionAt ?? ro.pickupAt ?? new Date(new Date(ro.arrivalAt).getTime() + 60 * 60 * 1000);
      const plate = order.vehicleSnapshot?.plate ? ` · ${order.vehicleSnapshot.plate}` : "";
      entries.push({
        start: new Date(ro.arrivalAt),
        end: new Date(end),
        resourceType: "resource",
        resourceId: String(ro.resourceId),
        source: "repair_order",
        sourceId: String(order._id),
        label: `${order.number}${plate}`,
      });
    }
    // Fleet & equipment: a resource in maintenance or out of service cannot be booked at all.
    const blocked = await WorkshopResource.find({ _id: { $in: resourceOids }, companyId, status: { $in: [...FLEET_UNAVAILABLE_STATUSES] } })
      .select("_id status")
      .lean<Array<{ _id: ObjectIdT; status: string }>>();
    for (const row of blocked) {
      entries.push({
        start: new Date(window.start.getTime() - DAY_MS),
        end: new Date(window.end.getTime() + DAY_MS),
        resourceType: "resource",
        resourceId: String(row._id),
        source: "fleet_status",
        sourceId: String(row._id),
        label: translate(params.locale, `fleet.statuses.${row.status}`),
      });
    }
  }
  return entries;
}

/** Display names of the people / resources / vehicles of a conflict list (company-scoped). */
async function namesOf(companyId: ObjectIdT, entries: readonly BusyEntry[]): Promise<Map<string, string>> {
  const ids = (type: BusyEntry["resourceType"]) => [...new Set(entries.filter((row) => row.resourceType === type).map((row) => row.resourceId))].filter(isId).map(toId);
  const [users, resources, vehicles] = await Promise.all([
    ids("person").length ? User.find({ _id: { $in: ids("person") }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>() : [],
    ids("resource").length ? WorkshopResource.find({ _id: { $in: ids("resource") }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>() : [],
    ids("vehicle").length ? Vehicle.find({ _id: { $in: ids("vehicle") }, companyId }).select("_id plate make model").lean<Array<{ _id: ObjectIdT; plate?: string; make?: string | null; model?: string | null }>>() : [],
  ]);
  const map = new Map<string, string>();
  for (const row of users) map.set(`person:${row._id}`, row.name ?? "");
  for (const row of resources) map.set(`resource:${row._id}`, row.name ?? "");
  for (const row of vehicles) map.set(`vehicle:${row._id}`, [row.make, row.model, row.plate].filter(Boolean).join(" "));
  return map;
}

/**
 * The conflicts of a booking about to be saved (empty = it can be saved). `settings` defaults to the company's
 * working time (Settings → Planning).
 */
export async function findPlanningConflicts(params: {
  companyId: string | ObjectIdT;
  candidate: ConflictCandidate;
  exclude?: ConflictExclusions;
  locale?: "en" | "fr";
  settings?: WorkingTime;
}): Promise<PlanningConflict[]> {
  const bounds = intervalBounds(params.candidate.intervals);
  if (!bounds) return [];
  const { candidate } = params;
  if (candidate.userIds.length === 0 && candidate.resourceIds.length === 0 && !candidate.vehicleId) return [];
  const companyId = toId(params.companyId);
  const settings = params.settings ?? (await loadCompanyPlanningContext(companyId)).planning;
  const locale = params.locale ?? "fr";
  const busy = await loadBusyEntries({
    companyId,
    window: bounds,
    userIds: candidate.userIds,
    resourceIds: candidate.resourceIds,
    vehicleIds: candidate.vehicleId ? [candidate.vehicleId] : [],
    exclude: params.exclude,
    settings,
    locale,
  });
  const hits = conflictsOf(candidate, busy);
  if (hits.length === 0) return [];
  const names = await namesOf(companyId, hits);
  return hits.slice(0, 50).map((hit) => ({
    resourceType: hit.resourceType,
    resourceId: hit.resourceId,
    resourceName: names.get(`${hit.resourceType}:${hit.resourceId}`) ?? "",
    source: hit.source,
    sourceId: hit.sourceId,
    label: hit.label,
    start: hit.start.toISOString(),
    end: hit.end.toISOString(),
  }));
}

/** Candidate of an assignment (one person, days and hours). */
export function assignmentCandidate(
  input: { userId: string; startDay: string; endDay: string; startTime?: string | null; endTime?: string | null },
  settings: WorkingTime
): ConflictCandidate {
  return { intervals: assignmentIntervals(input, settings), userIds: [input.userId], resourceIds: [] };
}
