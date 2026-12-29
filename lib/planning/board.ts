/**
 * Universal Planning spec (18 Dec 2026) §4 / §5 / §7: the ONE planner read model (pure, client-safe, unit tested).
 * Everything the planner shows becomes day blocks in Luxembourg wall time, whatever the store:
 * - assignments (ProjectAssignment): one block per occupied day (working days of a multi-day assignment), from the
 *   start time to the end time (default: the company's working day);
 * - bookings (CalendarEvent: garage appointments, equipment / vehicle reservations, planner bookings), cut per day;
 * - repair orders parked on a resource (arrival → expected completion), unless a booking of the same order already
 *   shows that resource, and never while waiting for parts / insurance or once ready;
 * - approved absences (masked « Unavailable » unless the viewer may see the type, A04) and pending ones for the
 *   person and the reviewers; internal events that block availability.
 * Rows (person, team, project, client, resource, vehicle, department) and counters are derived from the SAME blocks
 * on the client, so a cell and a counter can never disagree (Olavo, 18 Dec: « Assigned today » 0 with a visible entry).
 */
import { addDays, zonedDay, zonedTime, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { absenceIntervals, occupiedDays, overlaps, REPAIR_STEPS_NOT_RESERVING, type Interval } from "@/lib/planning/conflicts";
import { eachDay } from "@/lib/planning/constants";
import { minutesOf, type WorkingTime } from "@/lib/planning/resources";

export const BLOCK_KINDS = ["assignment", "booking", "repair_order", "absence", "internal"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export type BoardBlock = {
  /** Unique per block and day. */
  id: string;
  kind: BlockKind;
  /** Assignment, event, project (repair order) or absence id. */
  recordId: string;
  /** Rows saved together (several people / resources of one booking). */
  batchId: string | null;
  day: string;
  /** Wall times "HH:mm"; end "24:00" = until midnight. */
  start: string;
  end: string;
  allDay: boolean;
  userIds: string[];
  teamId: string | null;
  resourceIds: string[];
  vehicleId: string | null;
  projectId: string | null;
  clientName: string | null;
  /** Card heading: project / vehicle / booking title / "Unavailable". */
  title: string;
  /** Task, intervention or operation. */
  task: string;
  departmentKey: string | null;
  /** Repair-order workflow step or project status. */
  status: string | null;
  /** Overlaps another block of the same person / resource / vehicle (existing data saved before P05). */
  conflict: boolean;
  /** Whole span of the record (first and last day), for editing a multi-day assignment / booking. */
  spanStart?: string;
  spanEnd?: string;
  /** Absences: masked type (null = "Unavailable"), pending flag, half day. */
  absenceType?: string | null;
  pending?: boolean;
  half?: "morning" | "afternoon" | null;
};

/** `workingDays`: the person's own week (null = the company's); `lastDay`: their last day when they are leaving. */
export type BoardPerson = { id: string; name: string; jobTitle: string | null; departmentKey: string | null; teamIds: string[]; workingDays?: number[] | null; lastDay?: string | null };
export type BoardTeam = { id: string; name: string; color: string | null; memberIds: string[]; departmentKey: string | null };
/** assignedUserIds: the people the equipment / vehicle is assigned to (its operators, Fleet & equipment). */
export type BoardResource = { id: string; name: string; kind: string; reference: string | null; departmentKey: string | null; status?: string; assignedUserIds?: string[] };
export type BoardProject = {
  id: string;
  number: string;
  name: string;
  clientName: string | null;
  siteCity: string | null;
  status: string;
  workflowStep: string | null;
  supervisorId?: string | null;
  startDate: string | null;
  endDate: string | null;
  /** 0–100, average progress of the work items (spec §4 / P01). */
  progress?: number;
  color: string;
};
export type BoardVehicle = { id: string; label: string; plate: string; clientName: string | null };

export type BoardInput = {
  from: string;
  to: string;
  settings: WorkingTime;
  viewer: { userId: string; canSeeTeamAbsences: boolean };
  people: BoardPerson[];
  resources: BoardResource[];
  teams: BoardTeam[];
  projects: BoardProject[];
  vehicles: BoardVehicle[];
  assignments: Array<{ id: string; projectId: string; userId: string; startDay: string; endDay: string; startTime: string | null; endTime: string | null; intervention: string; teamId: string | null; batchId: string | null }>;
  bookings: Array<{
    id: string;
    title: string;
    type: string;
    start: Date;
    end: Date;
    allDay: boolean;
    attendeeIds: string[];
    resourceIds: string[];
    vehicleId: string | null;
    projectId: string | null;
    clientName: string | null;
    intervention: string | null;
    departmentKey: string | null;
    batchId: string | null;
  }>;
  repairOrders: Array<{ projectId: string; resourceId: string; arrivalAt: Date; end: Date; vehicleId: string | null; workflowStep: string | null; title: string; task: string }>;
  absences: Array<{ id: string; userId: string; type: string; status: "approved" | "pending"; startDay: string; endDay: string; halfDayStart: boolean; halfDayEnd: boolean }>;
  /** Blocking internal events, occurrences already expanded and participants resolved. */
  internal: Array<{ id: string; title: string; start: Date; end: Date; allDay: boolean; userIds: string[] }>;
  /** Projects people can be planned on (booking dialog): every planned / in-progress one not over yet. */
  assignableProjects?: Array<{ id: string; number: string; name: string }>;
};

/** Stable colour of a project (legend + card accent), from its id. */
export const PROJECT_COLORS = ["blue", "emerald", "amber", "violet", "rose", "cyan", "lime", "fuchsia", "orange", "teal", "indigo", "sky"] as const;
export function projectColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

const dayStartUtc = (day: string) => zonedWallTimeToUtc(day, "00:00");

/** Per-day wall-time pieces of an instant interval inside [from, to] (all-day events: whole days). */
export function splitByDay(interval: Interval & { allDay?: boolean }, from: string, to: string): Array<{ day: string; start: string; end: string }> {
  if (interval.allDay) {
    const first = interval.start.toISOString().slice(0, 10);
    const lastRaw = interval.end.toISOString().slice(0, 10);
    const last = lastRaw < first ? first : lastRaw;
    return eachDay(first < from ? from : first, last > to ? to : last).map((day) => ({ day, start: "00:00", end: "24:00" }));
  }
  if (interval.end.getTime() <= interval.start.getTime()) {
    const day = zonedDay(interval.start);
    return day >= from && day <= to ? [{ day, start: zonedTime(interval.start), end: zonedTime(interval.start) }] : [];
  }
  const firstDay = zonedDay(interval.start);
  const lastDay = zonedDay(new Date(interval.end.getTime() - 1));
  const out: Array<{ day: string; start: string; end: string }> = [];
  for (const day of eachDay(firstDay < from ? from : firstDay, lastDay > to ? to : lastDay)) {
    const dayBegin = dayStartUtc(day);
    const dayEnd = dayStartUtc(addDays(day, 1));
    const start = interval.start.getTime() > dayBegin.getTime() ? zonedTime(interval.start) : "00:00";
    const end = interval.end.getTime() < dayEnd.getTime() ? zonedTime(interval.end) : "24:00";
    out.push({ day, start, end });
  }
  return out;
}

const toMinutes = (time: string) => (time === "24:00" ? 1440 : minutesOf(time));

/** Two blocks of the same day overlap (strictly). */
export function blocksOverlap(a: Pick<BoardBlock, "day" | "start" | "end">, b: Pick<BoardBlock, "day" | "start" | "end">): boolean {
  return a.day === b.day && toMinutes(a.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(a.end);
}

/** Keys a block occupies (person / resource / vehicle). */
function occupancyKeys(block: BoardBlock): string[] {
  return [...block.userIds.map((id) => `person:${id}`), ...block.resourceIds.map((id) => `resource:${id}`), ...(block.vehicleId ? [`vehicle:${block.vehicleId}`] : [])];
}

/** Marks blocks that overlap another one on the same person / resource / vehicle (pending absences never count). */
export function markConflicts(blocks: BoardBlock[]): BoardBlock[] {
  const byKeyDay = new Map<string, BoardBlock[]>();
  for (const block of blocks) {
    if (block.kind === "absence" && block.pending) continue;
    for (const key of occupancyKeys(block)) {
      const bucket = `${key}|${block.day}`;
      byKeyDay.set(bucket, [...(byKeyDay.get(bucket) ?? []), block]);
    }
  }
  const conflicting = new Set<string>();
  for (const list of byKeyDay.values()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i];
        const b = list[j];
        if (a.recordId === b.recordId && a.kind === b.kind) continue;
        // Two unavailabilities of the same person are not a double booking.
        if ((a.kind === "absence" || a.kind === "internal") && (b.kind === "absence" || b.kind === "internal")) continue;
        if (blocksOverlap(a, b)) {
          conflicting.add(a.id);
          conflicting.add(b.id);
        }
      }
    }
  }
  return blocks.map((block) => (conflicting.has(block.id) ? { ...block, conflict: true } : block));
}

export type BoardResult = {
  range: { from: string; to: string };
  settings: WorkingTime;
  people: BoardPerson[];
  teams: BoardTeam[];
  resources: BoardResource[];
  projects: BoardProject[];
  vehicles: BoardVehicle[];
  blocks: BoardBlock[];
  assignableProjects: Array<{ id: string; number: string; name: string }>;
};

export function buildBoard(input: BoardInput): BoardResult {
  const { from, to, settings } = input;
  const blocks: BoardBlock[] = [];
  const projectById = new Map(input.projects.map((row) => [row.id, row]));
  const vehicleById = new Map(input.vehicles.map((row) => [row.id, row]));
  const resourceById = new Map(input.resources.map((row) => [row.id, row]));
  const personById = new Map(input.people.map((row) => [row.id, row]));
  const teamById = new Map(input.teams.map((row) => [row.id, row]));
  const base = { conflict: false, allDay: false, teamId: null, resourceIds: [] as string[], vehicleId: null, projectId: null, clientName: null, departmentKey: null, status: null, batchId: null };

  for (const row of input.assignments) {
    const project = projectById.get(row.projectId);
    const person = personById.get(row.userId);
    const team = row.teamId ? teamById.get(row.teamId) : undefined;
    for (const day of occupiedDays(row.startDay, row.endDay, settings)) {
      if (day < from || day > to) continue;
      blocks.push({
        ...base,
        id: `assignment-${row.id}-${day}`,
        kind: "assignment",
        recordId: row.id,
        batchId: row.batchId,
        day,
        start: row.startTime ?? settings.dayStart,
        end: row.endTime && minutesOf(row.endTime) > minutesOf(row.startTime ?? settings.dayStart) ? row.endTime : settings.dayEnd,
        userIds: [row.userId],
        teamId: row.teamId,
        projectId: row.projectId,
        clientName: project?.clientName ?? null,
        title: project?.name ?? "",
        task: row.intervention,
        spanStart: row.startDay,
        spanEnd: row.endDay,
        departmentKey: team?.departmentKey ?? person?.departmentKey ?? null,
        status: project?.workflowStep ?? project?.status ?? null,
      });
    }
  }

  const bookedOrderResources = new Set<string>();
  for (const row of input.bookings) {
    const project = row.projectId ? projectById.get(row.projectId) : undefined;
    const vehicle = row.vehicleId ? vehicleById.get(row.vehicleId) : undefined;
    if (row.projectId) for (const resourceId of row.resourceIds) bookedOrderResources.add(`${row.projectId}:${resourceId}`);
    const department = row.departmentKey ?? row.resourceIds.map((id) => resourceById.get(id)?.departmentKey).find(Boolean) ?? null;
    for (const piece of splitByDay({ start: row.start, end: row.end, allDay: row.allDay }, from, to)) {
      blocks.push({
        ...base,
        id: `booking-${row.id}-${piece.day}`,
        kind: "booking",
        recordId: row.id,
        batchId: row.batchId,
        day: piece.day,
        start: piece.start,
        end: piece.end,
        allDay: row.allDay,
        userIds: row.attendeeIds,
        resourceIds: row.resourceIds,
        vehicleId: row.vehicleId,
        projectId: row.projectId,
        clientName: row.clientName ?? project?.clientName ?? vehicle?.clientName ?? null,
        // Garage: the vehicle first (spec §5.1 « VW Golf – Revision »); elsewhere the project, else the booking title.
        title: vehicle?.label ?? project?.name ?? row.title,
        task: row.intervention || (vehicle || project ? row.title : ""),
        spanStart: row.allDay ? row.start.toISOString().slice(0, 10) : zonedDay(row.start),
        spanEnd: row.allDay ? row.end.toISOString().slice(0, 10) : zonedDay(new Date(Math.max(row.start.getTime(), row.end.getTime() - 1))),
        departmentKey: department,
        status: project?.workflowStep ?? null,
      });
    }
  }

  for (const row of input.repairOrders) {
    if (row.workflowStep && (REPAIR_STEPS_NOT_RESERVING as readonly string[]).includes(row.workflowStep)) continue;
    if (bookedOrderResources.has(`${row.projectId}:${row.resourceId}`)) continue;
    const project = projectById.get(row.projectId);
    for (const piece of splitByDay({ start: row.arrivalAt, end: row.end }, from, to)) {
      blocks.push({
        ...base,
        id: `repair_order-${row.projectId}-${row.resourceId}-${piece.day}`,
        kind: "repair_order",
        recordId: row.projectId,
        day: piece.day,
        start: piece.start,
        end: piece.end,
        userIds: [],
        resourceIds: [row.resourceId],
        vehicleId: row.vehicleId,
        projectId: row.projectId,
        clientName: project?.clientName ?? null,
        title: row.title,
        task: row.task,
        departmentKey: resourceById.get(row.resourceId)?.departmentKey ?? null,
        status: row.workflowStep,
      });
    }
  }

  for (const row of input.absences) {
    const mine = row.userId === input.viewer.userId;
    const reviewer = input.viewer.canSeeTeamAbsences;
    if (row.status === "pending" && !mine && !reviewer) continue;
    const type = mine || reviewer ? row.type : null;
    for (const piece of absenceIntervals({ startDay: row.startDay, endDay: row.endDay, halfDayStart: row.halfDayStart, halfDayEnd: row.halfDayEnd }, settings)) {
      if (piece.day < from || piece.day > to) continue;
      blocks.push({
        ...base,
        id: `absence-${row.id}-${piece.day}`,
        kind: "absence",
        recordId: row.id,
        day: piece.day,
        start: piece.half === "afternoon" ? zonedTime(piece.start) : "00:00",
        end: piece.half === "morning" ? zonedTime(piece.end) : "24:00",
        allDay: piece.half === null,
        userIds: [row.userId],
        title: "",
        task: "",
        absenceType: type,
        pending: row.status === "pending",
        half: piece.half,
      });
    }
  }

  for (const row of input.internal) {
    for (const piece of splitByDay({ start: row.start, end: row.end, allDay: row.allDay }, from, to)) {
      blocks.push({
        ...base,
        id: `internal-${row.id}-${piece.day}-${piece.start}`,
        kind: "internal",
        recordId: row.id,
        day: piece.day,
        start: piece.start,
        end: piece.end,
        allDay: row.allDay,
        userIds: row.userIds,
        title: row.title,
        task: "",
      });
    }
  }

  // Overlaps are checked by person / resource / vehicle; the result keeps the store order (day, then start time).
  const marked = markConflicts(blocks).sort((a, b) => (a.day === b.day ? toMinutes(a.start) - toMinutes(b.start) : a.day < b.day ? -1 : 1));
  return {
    range: { from, to },
    settings,
    people: input.people,
    teams: input.teams,
    resources: input.resources,
    projects: input.projects,
    vehicles: input.vehicles,
    blocks: marked,
    assignableProjects: input.assignableProjects ?? [],
  };
}

/** Within [dayStart, dayEnd] wall-time window? Used by the day timeline to clamp blocks. */
export function clampToWindow(block: Pick<BoardBlock, "start" | "end">, window: { start: string; end: string }): { start: number; end: number } | null {
  const start = Math.max(toMinutes(block.start), toMinutes(window.start));
  const end = Math.min(toMinutes(block.end), toMinutes(window.end));
  return end > start ? { start, end } : null;
}

export { overlaps, toMinutes };
