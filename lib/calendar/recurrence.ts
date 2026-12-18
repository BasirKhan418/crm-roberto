/**
 * Universal Planning spec (18 Dec 2026, §3.2 / §3.3): repeating internal events, expanded when read (never stored as
 * copies, so editing or deleting the event changes every occurrence). Pure, client-safe, unit tested.
 *
 * Occurrences keep the event's Luxembourg wall time (a weekly 09:00 meeting stays at 09:00 across the DST change):
 * the start is moved in calendar days / months on the Luxembourg date, then converted back to an instant. All-day
 * events are stored at 00:00 UTC of their calendar day and are moved on that date directly.
 */
import { addDays, zonedDay, zonedTime, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { RECURRENCE_MAX_OCCURRENCES, type RecurrenceFrequency } from "@/lib/planning/resources";

export type RecurringEvent = {
  start: Date;
  end: Date;
  allDay: boolean;
  recurrence: { frequency: RecurrenceFrequency; interval?: number | null; until?: Date | string | null } | null | undefined;
};

export type Occurrence = { start: Date; end: Date; index: number; day: string };

function shiftDay(day: string, frequency: RecurrenceFrequency, steps: number): string | null {
  if (frequency === "daily") return addDays(day, steps);
  if (frequency === "weekly") return addDays(day, steps * 7);
  const [year, month, date] = day.split("-").map(Number);
  const months = frequency === "monthly" ? steps : steps * 12;
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  // The 31st of a month without one (or 29 Feb of a common year) is skipped, as most calendars do.
  if (date > lastDay) return null;
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

/** The occurrences of an event overlapping [from, to). A non-repeating event is its own single occurrence. */
export function expandOccurrences(event: RecurringEvent, from: Date, to: Date): Occurrence[] {
  const start = new Date(event.start);
  const end = new Date(event.end);
  const duration = Math.max(0, end.getTime() - start.getTime());
  const firstDay = event.allDay ? start.toISOString().slice(0, 10) : zonedDay(start);
  const overlaps = (occurrenceStart: Date) => occurrenceStart.getTime() < to.getTime() && occurrenceStart.getTime() + Math.max(duration, 1) > from.getTime();
  if (!event.recurrence) return overlaps(start) ? [{ start, end, index: 0, day: firstDay }] : [];

  const interval = Math.max(1, Math.min(52, Math.floor(Number(event.recurrence.interval) || 1)));
  const until = event.recurrence.until ? new Date(event.recurrence.until) : null;
  // "until" is a day: occurrences starting on that day still count.
  const untilDay = until && !Number.isNaN(until.getTime()) ? until.toISOString().slice(0, 10) : null;
  const wallTime = event.allDay ? "00:00" : zonedTime(start);
  const result: Occurrence[] = [];
  for (let step = 0, guard = 0; guard < 5000 && result.length < RECURRENCE_MAX_OCCURRENCES; step += interval, guard += 1) {
    const day = shiftDay(firstDay, event.recurrence.frequency, step);
    if (day === null) continue;
    if (untilDay && day > untilDay) break;
    const occurrenceStart = event.allDay ? new Date(`${day}T00:00:00.000Z`) : zonedWallTimeToUtc(day, wallTime);
    if (occurrenceStart.getTime() >= to.getTime()) break;
    if (overlaps(occurrenceStart)) result.push({ start: occurrenceStart, end: new Date(occurrenceStart.getTime() + duration), index: step, day });
  }
  return result;
}

/** Latest instant an event (with its repeats) can still cover: the query bound of the feed. */
export function recurrenceHorizon(event: { end: Date; recurrence?: { until?: Date | string | null } | null }): Date | null {
  if (!event.recurrence) return new Date(event.end);
  if (!event.recurrence.until) return null;
  return new Date(new Date(event.recurrence.until).getTime() + 2 * 24 * 60 * 60 * 1000);
}
