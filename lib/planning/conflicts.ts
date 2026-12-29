/**
 * Universal Planning spec (18 Dec 2026) §4.5 / §7.1 / P05: when is a person, a resource or a customer vehicle already
 * taken (pure, client-safe, unit tested). Every interval is a pair of instants; wall times are Europe/Luxembourg.
 *
 * - An assignment reserves its person on each of its days, from its start time (default: the company's day start)
 *   to its end time (default: the day end). A multi-day assignment skips the non-working days strictly inside it
 *   (weekends and public holidays: a chantier over two weeks does not take them); its first and last day always count.
 * - An approved absence takes the whole day; a half day takes half of it: `halfDayStart` = the afternoon of the first
 *   day, `halfDayEnd` = the morning of the last day (one-day half absence = the afternoon).
 * - Two intervals conflict when they overlap strictly: 08:00–12:00 and 12:00–16:00 on the same day are both allowed.
 */
import { addDays, dayDate, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { isLuxembourgHoliday } from "@/lib/hr/public-holidays";
import { eachDay } from "@/lib/planning/constants";
import { middayOf, minutesOf, type WorkingTime } from "@/lib/planning/resources";

export type Interval = { start: Date; end: Date };

export type ConflictResourceType = "person" | "resource" | "vehicle";
export type ConflictSource = "assignment" | "booking" | "absence" | "internal_event" | "repair_order" | "fleet_status";

/** One reason a booking cannot be saved (returned with HTTP 409 and shown in the dialog). */
export type PlanningConflict = {
  resourceType: ConflictResourceType;
  resourceId: string;
  resourceName: string;
  source: ConflictSource;
  sourceId: string;
  /** What occupies it (project name, booking title, "Unavailable"…). */
  label: string;
  start: string;
  end: string;
};

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a day string. */
export function isoWeekday(day: string): number {
  const weekday = dayDate(day).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** The company works that day: one of its working days, and not a public holiday. */
export function isWorkingDay(day: string, settings: { workingDays: readonly number[]; publicHolidays?: boolean }): boolean {
  return settings.workingDays.includes(isoWeekday(day)) && !(settings.publicHolidays && isLuxembourgHoliday(day));
}

/** Days an assignment occupies: every working day of [startDay, endDay], plus its first and last day. */
export function occupiedDays(startDay: string, endDay: string, settings: { workingDays: readonly number[]; publicHolidays?: boolean }): string[] {
  if (endDay < startDay) return [];
  const days = eachDay(startDay, endDay);
  if (days.length <= 2) return days;
  return days.filter((day, index) => index === 0 || index === days.length - 1 || isWorkingDay(day, settings));
}

/** Wall-time interval of one day; an end at or before the start runs to the end of the day. */
export function dayInterval(day: string, startTime: string | null | undefined, endTime: string | null | undefined, settings: WorkingTime): Interval {
  const startText = Number.isFinite(minutesOf(startTime)) ? (startTime as string) : settings.dayStart;
  const endText = Number.isFinite(minutesOf(endTime)) ? (endTime as string) : settings.dayEnd;
  const start = zonedWallTimeToUtc(day, startText);
  const end = minutesOf(endText) > minutesOf(startText) ? zonedWallTimeToUtc(day, endText) : zonedWallTimeToUtc(addDays(day, 1), "00:00");
  return { start, end };
}

/** Intervals an assignment occupies (one per occupied day). */
export function assignmentIntervals(
  assignment: { startDay: string; endDay: string; startTime?: string | null; endTime?: string | null },
  settings: WorkingTime
): Array<Interval & { day: string }> {
  return occupiedDays(assignment.startDay, assignment.endDay, settings).map((day) => ({ day, ...dayInterval(day, assignment.startTime, assignment.endTime, settings) }));
}

/** Intervals an approved absence occupies (whole days, or half days split at the middle of the working day). */
export function absenceIntervals(
  absence: { startDay: string; endDay: string; halfDayStart?: boolean; halfDayEnd?: boolean },
  settings: WorkingTime
): Array<Interval & { day: string; half: "morning" | "afternoon" | null }> {
  if (absence.endDay < absence.startDay) return [];
  const midday = middayOf(settings);
  return eachDay(absence.startDay, absence.endDay).map((day) => {
    const wholeDay = { start: zonedWallTimeToUtc(day, "00:00"), end: zonedWallTimeToUtc(addDays(day, 1), "00:00") };
    const single = absence.startDay === absence.endDay;
    if (day === absence.startDay && absence.halfDayStart) return { day, half: "afternoon" as const, start: zonedWallTimeToUtc(day, midday), end: wholeDay.end };
    if (day === absence.endDay && absence.halfDayEnd && !single) return { day, half: "morning" as const, start: wholeDay.start, end: zonedWallTimeToUtc(day, midday) };
    if (single && absence.halfDayEnd) return { day, half: "afternoon" as const, start: zonedWallTimeToUtc(day, midday), end: wholeDay.end };
    return { day, half: null, ...wholeDay };
  });
}

/** A busy entry of the calendar of one person / resource / vehicle. */
export type BusyEntry = Interval & {
  resourceType: ConflictResourceType;
  resourceId: string;
  source: ConflictSource;
  sourceId: string;
  label: string;
};

/** Candidate = what is being saved: intervals and the people / resources / vehicle it takes. */
export type ConflictCandidate = { intervals: Interval[]; userIds: string[]; resourceIds: string[]; vehicleId?: string | null };

/** Busy entries the candidate overlaps (one per entry; names are added by the caller). */
export function conflictsOf(candidate: ConflictCandidate, busy: readonly BusyEntry[]): BusyEntry[] {
  const keys = new Set([
    ...candidate.userIds.map((id) => `person:${id}`),
    ...candidate.resourceIds.map((id) => `resource:${id}`),
    ...(candidate.vehicleId ? [`vehicle:${candidate.vehicleId}`] : []),
  ]);
  const seen = new Set<string>();
  const out: BusyEntry[] = [];
  for (const entry of busy) {
    const key = `${entry.resourceType}:${entry.resourceId}`;
    if (!keys.has(key)) continue;
    if (!candidate.intervals.some((interval) => overlaps(interval, entry))) continue;
    const dedupe = `${key}:${entry.source}:${entry.sourceId}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push(entry);
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Bounds of a set of intervals (null when empty). */
export function intervalBounds(intervals: readonly Interval[]): Interval | null {
  if (intervals.length === 0) return null;
  return {
    start: new Date(Math.min(...intervals.map((row) => row.start.getTime()))),
    end: new Date(Math.max(...intervals.map((row) => row.end.getTime()))),
  };
}

/** Workflow steps of a repair order that do NOT hold its bay / lift (spec §5.2: waiting for parts frees the lift). */
export const REPAIR_STEPS_NOT_RESERVING = ["waiting_parts", "awaiting_insurance", "ready", "delivered", "closed"] as const;
