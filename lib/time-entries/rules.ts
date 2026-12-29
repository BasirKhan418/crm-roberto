/**
 * M03/B6: pure time-entry rules (client-safe). Days are "YYYY-MM-DD" strings stored as 00:00 UTC;
 * "today" is the Europe/Luxembourg calendar day (M03-D17).
 */
import { zonedParts } from "@/lib/tasks/dates";

export const MIN_ENTRY_HOURS = 0.25;
/** At most 24 h per user per calendar day across all entries (409 time.dayLimit). */
export const MAX_DAY_HOURS = 24;
/** The worker edits/deletes their own entry within 7 days of creating it (projects:manage: any time), M03-D41. */
export const TIME_ENTRY_EDIT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** A day may be at most "tomorrow" (night shifts across time zones), M03 B6.2. */
export const MAX_DAYS_AHEAD = 1;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day "YYYY-MM-DD" (rejects 2026-02-30). */
export function isValidDayString(value: string): boolean {
  const match = DAY.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** Quarter-hour steps: 0.25, 0.5, 0.75, 1, … (quarters are exact in binary floating point). */
export function isQuarterHours(value: number): boolean {
  return Number.isFinite(value) && Number.isInteger(value * 4);
}

/** "YYYY-MM-DD" → the stored Date (00:00 UTC of that day). */
export function dayToDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Stored Date → "YYYY-MM-DD". */
export function dateToDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Europe/Luxembourg calendar day of `now`, shifted by `offsetDays`, as "YYYY-MM-DD". */
export function businessDay(now: Date, offsetDays = 0): string {
  const parts = zonedParts(now);
  return dateToDay(new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays)));
}

/** True when `day` is after today + MAX_DAYS_AHEAD (Luxembourg). */
export function isTooFarInFuture(day: string, now: Date): boolean {
  return day > businessDay(now, MAX_DAYS_AHEAD);
}

/** True when the worker may still change their own entry created at `createdAt`. */
export function withinEditWindow(createdAt: Date | null | undefined, now: Date): boolean {
  if (!createdAt) return false;
  return now.getTime() - new Date(createdAt).getTime() <= TIME_ENTRY_EDIT_WINDOW_MS;
}

/** Hours of other entries on the same day + the new hours must stay ≤ 24 (to the minute: clock-ins are not rounded). */
export function exceedsDayLimit(existingHours: number, newHours: number): boolean {
  return Math.round((existingHours + newHours) * 60) > MAX_DAY_HOURS * 60;
}
