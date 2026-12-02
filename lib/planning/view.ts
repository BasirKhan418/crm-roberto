/**
 * M05/F1: pure, client-safe helpers of the /planning page (range per view, navigation, mobile agenda grouping).
 * Days are "YYYY-MM-DD" Luxembourg days (M05-D3), the same strings GET /api/planning takes and returns.
 *
 * Ranges (M05-D32): day = the anchor day; week = Monday → Sunday of the anchor; month = the anchor's calendar month
 * (28–31 day columns, within the API's 42-day cap). The calendar's 6-week month grid is not reused because the
 * planning month is a Gantt: columns outside the month would only widen it.
 */
import { addDays, isDayString, startOfWeekDay } from "@/lib/calendar/view";
import type { PlanningPersonRow, PlanningProjectRow } from "@/lib/planning/build-planning";
import { isPlanningGranularity, type PlanningGranularity } from "@/lib/planning/constants";

export const PLANNING_MODES = ["sites", "people"] as const;
export type PlanningMode = (typeof PLANNING_MODES)[number];

export function isPlanningMode(value: unknown): value is PlanningMode {
  return typeof value === "string" && (PLANNING_MODES as readonly string[]).includes(value);
}

/** Last day of the anchor's month. */
export function endOfMonthDay(anchor: string): string {
  const [year, month] = anchor.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** Inclusive API range of a view around its anchor day. */
export function planningRange(granularity: PlanningGranularity, anchor: string): { from: string; to: string } {
  if (granularity === "day") return { from: anchor, to: anchor };
  if (granularity === "week") {
    const from = startOfWeekDay(anchor);
    return { from, to: addDays(from, 6) };
  }
  return { from: `${anchor.slice(0, 7)}-01`, to: endOfMonthDay(anchor) };
}

/** Anchor of the previous / next period (the month keeps day 1 so short months never skip). */
export function shiftPlanningAnchor(granularity: PlanningGranularity, anchor: string, direction: 1 | -1): string {
  if (granularity === "day") return addDays(anchor, direction);
  if (granularity === "week") return addDays(anchor, 7 * direction);
  const [year, month] = anchor.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + direction, 1)).toISOString().slice(0, 10);
}

/** Query-string state of the page, validated (unknown values fall back to the defaults). */
export function readPlanningQuery(
  params: { view?: string | null; date?: string | null; mode?: string | null },
  today: string,
  defaultView: PlanningGranularity
): { granularity: PlanningGranularity; anchor: string; mode: PlanningMode } {
  return {
    granularity: isPlanningGranularity(params.view) ? params.view : defaultView,
    anchor: isDayString(params.date) ? params.date : today,
    mode: isPlanningMode(params.mode) ? params.mode : "sites",
  };
}

/** First day a new assignment proposes: today when the range contains it, else the range start. */
export function defaultAssignmentDay(range: { from: string; to: string }, today: string): string {
  return today >= range.from && today <= range.to ? today : range.from;
}

/** Inclusive column span (0-based indexes into the buckets) a project bar covers, or null when it shows nothing. */
export function barSpan(project: Pick<PlanningProjectRow, "startDate" | "endDate">, days: readonly string[]): { start: number; end: number } | null {
  if (days.length === 0) return null;
  const first = days[0];
  const last = days[days.length - 1];
  const start = project.startDate ?? first;
  const end = project.endDate ?? last;
  if (start > last || end < first) return null;
  const startIndex = start <= first ? 0 : days.indexOf(start);
  const endIndex = end >= last ? days.length - 1 : days.indexOf(end);
  if (startIndex < 0 || endIndex < 0 || endIndex < startIndex) return null;
  return { start: startIndex, end: endIndex };
}

export type AgendaSite = { project: PlanningProjectRow; assigned: number };
export type AgendaAbsence = { person: PlanningPersonRow; type: string | null; status: "approved" | "pending" | null; partial: boolean };
export type AgendaDay = { day: string; sites: AgendaSite[]; absent: AgendaAbsence[] };

/**
 * Mobile agenda: per day of the range, the sites running that day (inside their dates, or with someone planned)
 * and the people absent that day (approved or pending). Upcoming sites that do not run in the range are left out.
 */
export function agendaDays(days: readonly string[], projects: readonly PlanningProjectRow[], people: readonly PlanningPersonRow[]): AgendaDay[] {
  return days.map((day, index) => {
    const sites = projects
      .filter((project) => {
        const assigned = project.assignedCountByBucket[index] ?? 0;
        const inDates = (project.startDate === null || project.startDate <= day) && (project.endDate === null || project.endDate >= day);
        return assigned > 0 || (inDates && !project.upcoming);
      })
      .map((project) => ({ project, assigned: project.assignedCountByBucket[index] ?? 0 }));
    const absent = people
      .filter((person) => person.absenceStatusByBucket[index] !== null && person.absenceStatusByBucket[index] !== undefined)
      .map((person) => ({
        person,
        type: person.absenceTypeByBucket[index] ?? null,
        status: person.absenceStatusByBucket[index] ?? null,
        partial: person.availabilityByBucket[index] === "partial",
      }));
    return { day, sites, absent };
  });
}
