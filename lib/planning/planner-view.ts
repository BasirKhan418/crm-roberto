/**
 * Universal Planning spec (18 Dec 2026) + approved compact mockups: pure view helpers of the planner (client-safe,
 * unit tested). The period (day / week / month / list / gantt) and the grouping (rows) are independent; rows, cells
 * and counters all come from the same board blocks (lib/planning/board.ts).
 */
import { addDays, startOfWeekDay } from "@/lib/calendar/view";
import type { BoardBlock, BoardResult } from "@/lib/planning/board";
import { toMinutes } from "@/lib/planning/board";
import { isoWeekday, isWorkingDay } from "@/lib/planning/conflicts";
import { eachDay } from "@/lib/planning/constants";
import type { PlanningDepartment, PlanningGrouping } from "@/lib/planning/resources";

export const PLANNER_PERIODS = ["day", "week", "month", "list", "gantt"] as const;
export type PlannerPeriod = (typeof PLANNER_PERIODS)[number];

export function isPlannerPeriod(value: unknown): value is PlannerPeriod {
  return typeof value === "string" && (PLANNER_PERIODS as readonly string[]).includes(value);
}

function endOfMonth(anchor: string): string {
  const [year, month] = anchor.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** Fetched range of a period around its anchor (inclusive days). List = the week; Gantt = the month. */
export function plannerRange(period: PlannerPeriod, anchor: string): { from: string; to: string } {
  if (period === "day") return { from: anchor, to: anchor };
  if (period === "week" || period === "list") {
    const from = startOfWeekDay(anchor);
    return { from, to: addDays(from, 6) };
  }
  return { from: `${anchor.slice(0, 7)}-01`, to: endOfMonth(anchor) };
}

/** Anchor of the previous / next period. */
export function shiftPlannerAnchor(period: PlannerPeriod, anchor: string, direction: 1 | -1): string {
  if (period === "day") return addDays(anchor, direction);
  if (period === "week" || period === "list") return addDays(anchor, 7 * direction);
  const [year, month] = anchor.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + direction, 1)).toISOString().slice(0, 10);
}

/** Columns shown: working days, plus the weekend when asked or when something is planned on it. */
export function visiblePlannerDays(range: { from: string; to: string }, options: { showWeekend: boolean; workingDays: readonly number[]; blocks: readonly BoardBlock[] }): string[] {
  const busy = new Set(options.blocks.filter((block) => block.kind !== "absence" && block.kind !== "internal").map((block) => block.day));
  return eachDay(range.from, range.to).filter((day) => options.showWeekend || options.workingDays.includes(isoWeekday(day)) || busy.has(day));
}

/** Is it a working day for this row: a person follows their own week and stops after their last day, the rest the company. */
export function rowWorksOn(board: Pick<BoardResult, "people" | "settings">, grouping: PlanningGrouping, rowId: string, day: string): boolean {
  const person = grouping === "person" ? board.people.find((row) => row.id === rowId) : undefined;
  if (person?.lastDay && day > person.lastDay) return false;
  return isWorkingDay(day, { ...board.settings, workingDays: person?.workingDays ?? board.settings.workingDays });
}

/** meta: a second detail line (project: supervisor · dates); progress: 0–100 bar under a project row. */
export type PlannerRow = { id: string; name: string; subtitle: string | null; color?: string | null; meta?: string | null; progress?: number | null };

export type RowContext = {
  board: BoardResult;
  departments: PlanningDepartment[];
  /** resourceStatus: text of a resource that cannot be booked (Fleet & equipment: maintenance, out of service). */
  labels: { noTeam: string; resourceStatus?: Record<string, string>; members?: (count: number) => string; workload?: (minutes: number) => string; dates?: (start: string | null, end: string | null) => string | null };
};

/** Rows of a grouping. Customer vehicles and clients only appear when something is planned for them. */
export function plannerRows(grouping: PlanningGrouping, context: RowContext, blocks: readonly BoardBlock[]): PlannerRow[] {
  const { board } = context;
  const personName = new Map(board.people.map((row) => [row.id, row.name]));
  const teamName = new Map(board.teams.map((row) => [row.id, row.name]));
  switch (grouping) {
    case "person":
      // Spec §4.1 (« Marco / Team A »): the role and the team(s) under the name.
      return board.people.map((row) => ({
        id: row.id,
        name: row.name,
        subtitle: [row.jobTitle, row.teamIds.map((id) => teamName.get(id)).filter(Boolean).join(", ")].filter(Boolean).join(" · ") || null,
      }));
    case "team":
      // Spec §5: the team's workload (planned hours of its members in the period) and its employees.
      return board.teams.map((row) => {
        const members = new Set(row.memberIds);
        const minutes = blocks
          .filter(isWorkBlock)
          .reduce((total, block) => total + block.userIds.filter((id) => members.has(id)).length * Math.max(0, toMinutes(block.end) - toMinutes(block.start)), 0);
        return {
          id: row.id,
          name: row.name,
          subtitle: [context.labels.members ? context.labels.members(row.memberIds.length) : `${row.memberIds.length}`, minutes && context.labels.workload ? context.labels.workload(minutes) : null].filter(Boolean).join(" · "),
          meta: row.memberIds.map((id) => personName.get(id)).filter(Boolean).join(", ") || null,
          color: row.color,
        };
      });
    case "project": {
      const used = new Set(blocks.map((block) => block.projectId).filter(Boolean));
      return board.projects
        .filter((row) => used.has(row.id) || row.status === "in_progress" || row.status === "planned")
        .sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || a.number.localeCompare(b.number))
        .map((row) => ({
          id: row.id,
          name: row.name,
          subtitle: [row.number, row.clientName ?? row.siteCity].filter(Boolean).join(" · "),
          // Spec §4: supervisor, dates and progress on the project row.
          meta: [row.supervisorId ? personName.get(row.supervisorId) : null, context.labels.dates?.(row.startDate, row.endDate)].filter(Boolean).join(" · ") || null,
          progress: typeof row.progress === "number" ? row.progress : null,
          color: row.color,
        }));
    }
    case "client": {
      const names = [...new Set(blocks.map((block) => block.clientName).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));
      return names.map((name) => ({ id: name, name, subtitle: null }));
    }
    case "resource":
      return board.resources.map((row) => {
        const blocked = row.status && row.status !== "available" ? (context.labels.resourceStatus?.[row.status] ?? row.status) : null;
        // Approved garage mockup: the department under the equipment (« Mécanique »); else its reference / plate.
        const department = row.departmentKey ? context.departments.find((entry) => entry.key === row.departmentKey)?.label : null;
        // Spec §4: the assigned operator(s) of the equipment / vehicle.
        const operators = (row.assignedUserIds ?? []).map((id) => personName.get(id)).filter(Boolean).join(", ");
        return { id: row.id, name: row.name, subtitle: [blocked, department ?? row.reference].filter(Boolean).join(" · ") || null, meta: operators || null };
      });
    case "vehicle": {
      const used = new Set(blocks.map((block) => block.vehicleId).filter(Boolean));
      return board.vehicles.filter((row) => used.has(row.id)).map((row) => ({ id: row.id, name: row.label || row.plate, subtitle: row.label ? row.plate : row.clientName }));
    }
    case "department":
      return context.departments.map((row) => ({ id: row.key, name: row.label, subtitle: null, color: row.color }));
    default:
      return [];
  }
}

/** Does a block belong to a row of the grouping? */
export function blockInRow(block: BoardBlock, grouping: PlanningGrouping, rowId: string, board: BoardResult): boolean {
  switch (grouping) {
    case "person":
      return block.userIds.includes(rowId);
    case "team": {
      if (block.teamId === rowId) return true;
      if (block.kind === "absence" || block.kind === "internal") return false;
      const team = board.teams.find((row) => row.id === rowId);
      return Boolean(team && block.userIds.some((id) => team.memberIds.includes(id)));
    }
    case "project":
      return block.projectId === rowId;
    case "client":
      return block.clientName === rowId;
    case "resource":
      return block.resourceIds.includes(rowId);
    case "vehicle":
      return block.vehicleId === rowId;
    case "department":
      return block.departmentKey === rowId;
    default:
      return false;
  }
}

/** One card of a cell: blocks of the same work at the same hours become one card (« 2 employees »). */
export type CellCard = { key: string; block: BoardBlock; blocks: BoardBlock[]; userIds: string[] };

export function cardsOf(blocks: readonly BoardBlock[], grouping: PlanningGrouping): CellCard[] {
  if (grouping === "person") return blocks.map((block) => ({ key: block.id, block, blocks: [block], userIds: block.userIds }));
  const cards = new Map<string, CellCard>();
  for (const block of blocks) {
    // Team rows: the members on the same site at the same hours are one card (« Villa Bissen · 2 employees »).
    // One booking saved together (people + equipment) is one card outside the person rows.
    const key = block.batchId
      ? ["batch", block.batchId, block.start, block.end].join("|")
      : [block.kind, block.projectId ?? block.recordId, block.vehicleId ?? "", grouping === "team" ? "" : block.task, block.start, block.end].join("|");
    const card = cards.get(key);
    if (card) {
      card.blocks.push(block);
      card.userIds = [...new Set([...card.userIds, ...block.userIds])];
      card.block = card.block.conflict ? card.block : block.conflict || (card.block.kind !== "assignment" && block.kind === "assignment") ? block : card.block;
    } else {
      cards.set(key, { key: `${key}|${block.day}`, block, blocks: [block], userIds: [...block.userIds] });
    }
  }
  return [...cards.values()].sort((a, b) => toMinutes(a.block.start) - toMinutes(b.block.start));
}

/** Simplified status of a block from the repair-order step or the project status (spec §5.1). */
export type SimpleStatus = "planned" | "in_progress" | "waiting" | "waiting_parts" | "done" | "on_hold";
export function simpleStatus(status: string | null): SimpleStatus {
  switch (status) {
    case "received":
    case "diagnosis":
    case "repairing":
    case "quality_control":
    case "in_progress":
      return "in_progress";
    case "quote_sent":
    case "awaiting_insurance":
      return "waiting";
    case "waiting_parts":
      return "waiting_parts";
    case "ready":
    case "delivered":
    case "closed":
    case "completed":
      return "done";
    case "on_hold":
      return "on_hold";
    default:
      return "planned";
  }
}

export const isWorkBlock = (block: BoardBlock) => block.kind === "assignment" || block.kind === "booking" || block.kind === "repair_order";

export type PlannerCounters = { people: number; projects: number; work: number; vehicles: number; inProgress: number; conflicts: number };

/** Counters of the status line, from exactly the blocks the grid shows. */
/**
 * Counters of what the grid shows (P05, Olavo 18 Dec): the cards of every row and day; a card shared by several
 * people (« 2 employees ») counts one assignment per person, a card without people (equipment) counts one.
 */
export function plannerCountersOfCards(cards: readonly CellCard[], peopleCount: number): PlannerCounters {
  const base = plannerCounters(cards.flatMap((card) => card.blocks), peopleCount);
  const work = cards.filter((card) => isWorkBlock(card.block)).reduce((sum, card) => sum + Math.max(1, card.userIds.length), 0);
  return { ...base, work };
}

export function plannerCounters(blocks: readonly BoardBlock[], peopleCount: number): PlannerCounters {
  const work = blocks.filter(isWorkBlock);
  const conflictRecords = new Set(blocks.filter((block) => block.conflict).map((block) => `${block.kind}:${block.recordId}:${block.day}`));
  return {
    people: peopleCount,
    projects: new Set(work.map((block) => block.projectId).filter(Boolean)).size,
    work: work.length,
    vehicles: new Set(work.map((block) => block.vehicleId).filter(Boolean)).size,
    inProgress: work.filter((block) => simpleStatus(block.status) === "in_progress").length,
    conflicts: conflictRecords.size,
  };
}

/** Text search over a block (project, title, task, client, people names). */
export function matchesSearch(block: BoardBlock, query: string, names: ReadonlyMap<string, string>, board: BoardResult): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const project = block.projectId ? board.projects.find((row) => row.id === block.projectId) : undefined;
  const vehicle = block.vehicleId ? board.vehicles.find((row) => row.id === block.vehicleId) : undefined;
  const haystack = [block.title, block.task, block.clientName, project?.number, project?.name, vehicle?.plate, ...block.userIds.map((id) => names.get(id))]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

/** Lanes of a day timeline: overlapping blocks of one row go one under the other. */
export function laneBlocks<T extends { start: string; end: string }>(blocks: readonly T[]): Array<{ item: T; lane: number }> {
  const lanes: number[] = [];
  const out: Array<{ item: T; lane: number }> = [];
  for (const item of [...blocks].sort((a, b) => toMinutes(a.start) - toMinutes(b.start))) {
    let lane = lanes.findIndex((end) => end <= toMinutes(item.start));
    if (lane < 0) lane = lanes.length;
    lanes[lane] = toMinutes(item.end);
    out.push({ item, lane });
  }
  return out;
}

/** Gantt: consecutive days of the same work in a row merged into one bar. */
export function ganttRuns(blocksByDay: ReadonlyArray<readonly BoardBlock[]>): Array<{ block: BoardBlock; start: number; end: number; lane: number }> {
  const runs: Array<{ block: BoardBlock; start: number; end: number; lane: number }> = [];
  const open = new Map<string, { block: BoardBlock; start: number; end: number; lane: number }>();
  blocksByDay.forEach((blocks, index) => {
    const seen = new Set<string>();
    for (const block of blocks) {
      const key = `${block.kind}|${block.projectId ?? block.recordId}|${block.vehicleId ?? ""}|${block.absenceType ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const run = open.get(key);
      if (run && run.end === index - 1) run.end = index;
      else {
        const next = { block, start: index, end: index, lane: 0 };
        open.set(key, next);
        runs.push(next);
      }
    }
  });
  const laneEnds: number[] = [];
  for (const run of runs.sort((a, b) => a.start - b.start)) {
    let lane = laneEnds.findIndex((end) => end < run.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = run.end;
    run.lane = lane;
  }
  return runs;
}

/** Hour columns of the day timeline (working hours rounded to whole hours). */
export function timelineHours(dayStart: string, dayEnd: string): { start: number; end: number; hours: number[] } {
  const start = Math.floor(toMinutes(dayStart) / 60) * 60;
  const endRaw = Math.ceil(toMinutes(dayEnd) / 60) * 60;
  const end = Math.max(start + 60, Math.min(1440, endRaw));
  const hours: number[] = [];
  for (let minute = start; minute < end; minute += 60) hours.push(minute / 60);
  return { start, end, hours };
}
