/**
 * Garage sector (§5): pure helpers of the workshop board (client-safe). A column is a calendar day (a Date at local
 * midnight, used as a label); what falls on it is computed in Luxembourg time like the calendar (BUSINESS_TIME_ZONE),
 * whatever the viewer's time zone. An item shows on every day its [start, end) overlaps. Lanes: one per active
 * resource, then "unassigned" when needed.
 */
import { businessToday, zonedDay, zonedWallTimeToUtc } from '@/lib/calendar/view';

export const BOARD_DAYS = 7;

/** Monday 00:00 (local) of the week of `date`. */
export function weekStart(date: Date): Date {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (day.getDay() + 6) % 7;
  day.setDate(day.getDate() - offset);
  return day;
}

/** `count` consecutive local days from `start` (DST-safe: built with setDate, never by adding milliseconds). */
export function boardDays(start: Date, count = BOARD_DAYS): Date[] {
  return Array.from({ length: count }, (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
}

export function addDaysLocal(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Luxembourg midnight (UTC instant) of a board day. */
export function businessDayStart(day: Date): Date {
  return zonedWallTimeToUtc(dayParam(day), '00:00');
}

/** The board day of today in Luxembourg. */
export function businessTodayParam(now: Date = new Date()): string {
  return businessToday(now);
}

/** Items overlapping the Luxembourg day [day, next day). A zero-length item counts on its start day. */
export function itemsOnDay<T extends { start: string; end: string }>(items: T[], day: Date): T[] {
  const from = businessDayStart(day).getTime();
  const to = businessDayStart(addDaysLocal(day, 1)).getTime();
  return items.filter((item) => {
    const start = new Date(item.start).getTime();
    const end = Math.max(new Date(item.end).getTime(), start + 1);
    return start < to && end > from;
  });
}

export const UNASSIGNED_LANE = 'unassigned';

/** Lanes of the board: every resource (in order), then "unassigned" when an item has no (active) resource. */
export function boardLanes<R extends { _id: string; name: string }>(resources: R[], items: Array<{ resourceId: string | null }>): Array<{ key: string; resource: R | null }> {
  const lanes: Array<{ key: string; resource: R | null }> = resources.map((resource) => ({ key: resource._id, resource }));
  if (items.some((item) => !item.resourceId)) lanes.push({ key: UNASSIGNED_LANE, resource: null });
  return lanes;
}

export const laneOf = (item: { resourceId: string | null }) => item.resourceId ?? UNASSIGNED_LANE;

/** yyyy-mm-dd of a local day (URL state). */
export function dayParam(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The local day of a yyyy-mm-dd parameter, or null. */
export function parseDayParam(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) || dayParam(date) !== value ? null : date;
}

/** Whether the item spans more than one Luxembourg day (the board shows "→ date" on it). */
export function spansDays(item: { start: string; end: string }): boolean {
  const start = new Date(item.start);
  const end = new Date(Math.max(new Date(item.end).getTime() - 1, start.getTime()));
  return zonedDay(start) !== zonedDay(end);
}

