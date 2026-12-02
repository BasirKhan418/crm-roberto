/**
 * M05: planning constants and day helpers (pure, client-safe). Days are "YYYY-MM-DD" Europe/Luxembourg calendar days,
 * stored as 00:00 UTC of that date (M03-D21, M05-D3). Wall times are "HH:mm" in Luxembourg.
 */
import { addDays, dayDate, isDayString } from "@/lib/calendar/view";

export const ASSIGNMENT_ROLES = ["supervisor", "worker"] as const;
export type AssignmentRole = (typeof ASSIGNMENT_ROLES)[number];

export const ASSIGNMENT_INSTRUCTIONS_MAX = 4000;
/** Longest assignment (days, inclusive): bounds the reminder fan-out of one assignment (M05-D4). */
export const ASSIGNMENT_MAX_DAYS = 366;

export const PLANNING_GRANULARITIES = ["day", "week", "month"] as const;
export type PlanningGranularity = (typeof PLANNING_GRANULARITIES)[number];

/** Max range per granularity (days, inclusive): day 1, week 7, month 42 (6-week grid). */
export const PLANNING_MAX_DAYS: Record<PlanningGranularity, number> = { day: 1, week: 7, month: 42 };

/** "Upcoming" = starts within this many days after the range start. */
export const PLANNING_UPCOMING_DAYS = 30;

/** Project statuses shown as "active" in planning. */
export const PLANNING_ACTIVE_STATUSES = ["planned", "in_progress"] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function isTimeString(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Stored Date (00:00 UTC) of a day string. */
export function dayToDate(day: string): Date {
  return dayDate(day);
}

/** Day string of a stored day Date (00:00 UTC). */
export function dateToDay(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10);
}

/** Inclusive number of days from `from` to `to` (0 when `to` is before `from`). */
export function daySpan(from: string, to: string): number {
  const diff = Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / DAY_MS);
  return diff < 0 ? 0 : diff + 1;
}

/** Every day from `from` to `to`, inclusive. */
export function eachDay(from: string, to: string): string[] {
  const count = daySpan(from, to);
  return Array.from({ length: count }, (_, index) => addDays(from, index));
}

/** True when [aStart, aEnd] and [bStart, bEnd] (inclusive day strings) share at least one day. */
export function daysOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function isPlanningGranularity(value: unknown): value is PlanningGranularity {
  return typeof value === "string" && (PLANNING_GRANULARITIES as readonly string[]).includes(value);
}

export { addDays, isDayString };
