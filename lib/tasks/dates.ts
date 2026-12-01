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

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function intlParts(date: Date, timeZone: string): ZonedParts {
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

function intlOffset(date: Date, timeZone: string): number {
  const p = intlParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

const HOUR_MS = 60 * 60 * 1000;
const OFFSET_CACHE_LIMIT = 20_000;
/** `${timeZone}|${UTC hour index}` → the zone's offset during that whole hour, or null when it changes inside it. */
const hourOffsetCache = new Map<string, number | null>();

/**
 * M03/T7: Intl.formatToParts costs microseconds per call and the calendar feed calls this for thousands of
 * deadlines. The offset is cached per UTC hour, and only when it is the same at the first and the last
 * millisecond of that hour (no transition inside it; zones never change twice within an hour). Hours that
 * contain a transition (e.g. Lord Howe's 30-minute shift) always use Intl, so results are identical.
 */
function hourOffset(date: Date, timeZone: string): number | null {
  const hour = Math.floor(date.getTime() / HOUR_MS);
  const key = `${timeZone}|${hour}`;
  const cached = hourOffsetCache.get(key);
  if (cached !== undefined) return cached;
  const start = intlOffset(new Date(hour * HOUR_MS), timeZone);
  const end = intlOffset(new Date(hour * HOUR_MS + HOUR_MS - 1), timeZone);
  const value = start === end ? start : null;
  if (hourOffsetCache.size >= OFFSET_CACHE_LIMIT) hourOffsetCache.clear();
  hourOffsetCache.set(key, value);
  return value;
}

/** Wall-clock parts of `date` in `timeZone`. */
export function zonedParts(date: Date, timeZone = BUSINESS_TIME_ZONE): ZonedParts {
  const time = date.getTime();
  // The fast path covers years 1000–9999 (Intl formats other years differently); anything else uses Intl.
  if (!Number.isFinite(time) || time < -30_610_224_000_000 || time > 253_402_300_799_000) return intlParts(date, timeZone);
  const offset = hourOffset(date, timeZone);
  if (offset === null) return intlParts(date, timeZone);
  const local = new Date(Math.floor(time / 1000) * 1000 + offset);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    second: local.getUTCSeconds(),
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
