/**
 * M03/B2: calendar-day boundaries in the company time zone (Europe/Luxembourg), pure and client-safe.
 * "Overdue" = due before today's start; "due today" = due within today, both in Luxembourg time, so a task
 * due on 1 December is overdue from 00:00 Luxembourg time on 2 December (23:00 UTC in winter).
 */
export const BUSINESS_TIME_ZONE = "Europe/Luxembourg";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatterCache.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, value);
  }
  return value;
}

/** Wall-clock parts of `date` in `timeZone`. */
export function zonedParts(date: Date, timeZone = BUSINESS_TIME_ZONE) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** Offset (ms) of `timeZone` from UTC at `date` (positive east of Greenwich). */
function offsetAt(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** UTC instant of 00:00 local time on year-month-day in `timeZone` (DST-safe). */
export function zonedMidnight(year: number, month: number, day: number, timeZone = BUSINESS_TIME_ZONE): Date {
  const guess = Date.UTC(year, month - 1, day);
  const first = guess - offsetAt(new Date(guess), timeZone);
  const second = guess - offsetAt(new Date(first), timeZone);
  return new Date(second);
}

/** [start of today, start of tomorrow) in `timeZone`, as UTC instants. */
export function dayBounds(now: Date, timeZone = BUSINESS_TIME_ZONE): { start: Date; end: Date } {
  const p = zonedParts(now, timeZone);
  const start = zonedMidnight(p.year, p.month, p.day, timeZone);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  const end = zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone);
  return { start, end };
}

/** Start of the day `days` after today (negative = before) in `timeZone`. */
export function dayStartOffset(now: Date, days: number, timeZone = BUSINESS_TIME_ZONE): Date {
  const p = zonedParts(now, timeZone);
  const target = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return zonedMidnight(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate(), timeZone);
}
