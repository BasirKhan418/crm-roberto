/**
 * M03/F4: pure, client-safe helpers of the /calendar page (no calendar library, M03 §9).
 * Days are "YYYY-MM-DD" strings in the company time zone (Europe/Luxembourg), so the grid is the same
 * whatever the browser's zone: all-day items sit at 00:00 UTC of their day (D21) and keep their UTC date;
 * timed appointments take the Luxembourg day and hour of their instant.
 */
import { BUSINESS_TIME_ZONE, zonedParts } from "@/lib/tasks/dates";

export const CALENDAR_VIEWS = ["month", "week", "day", "agenda"] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** Hourly grid of the week/day views (M03 §6 F4: 07:00–20:00). */
export const GRID_START_HOUR = 7;
export const GRID_END_HOUR = 20;
/** Agenda length from the anchor day. */
export const AGENDA_DAYS = 30;
/** Chips shown per month cell before "+N". */
export const MONTH_CHIPS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

export type CalendarViewItem = { id: string; start: string; end: string; allDay: boolean };

export function isCalendarView(value: unknown): value is CalendarView {
  return typeof value === "string" && (CALENDAR_VIEWS as readonly string[]).includes(value);
}

const pad = (value: number) => String(value).padStart(2, "0");

export function isDayString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** UTC midnight Date of a day string. */
export function dayDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function addDays(day: string, days: number): string {
  return new Date(dayDate(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  return (dayDate(day).getUTCDay() + 6) % 7;
}

export function startOfWeekDay(day: string): string {
  return addDays(day, -weekdayIndex(day));
}

/** Today in Luxembourg. */
export function businessToday(now: Date = new Date()): string {
  return zonedDay(now);
}

/** Luxembourg calendar day of an instant. */
export function zonedDay(instant: Date): string {
  const parts = zonedParts(instant, BUSINESS_TIME_ZONE);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** Luxembourg "HH:mm" of an instant. */
export function zonedTime(instant: Date): string {
  const parts = zonedParts(instant, BUSINESS_TIME_ZONE);
  return `${pad(parts.hour % 24)}:${pad(parts.minute)}`;
}

/** Luxembourg wall time ("YYYY-MM-DD", "HH:mm") → UTC instant (DST-safe: offset re-checked once). */
export function zonedWallTimeToUtc(day: string, time: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, date, hour || 0, minute || 0);
  const offsetAt = (instant: number) => {
    const parts = zonedParts(new Date(instant), BUSINESS_TIME_ZONE);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second) - Math.floor(instant / 1000) * 1000;
  };
  const first = wall - offsetAt(wall);
  return new Date(wall - offsetAt(first));
}

/** Days shown by a view around its anchor day. Month = 6 full weeks starting on Monday. */
export function visibleDays(view: CalendarView, anchor: string): string[] {
  let first: string;
  let count: number;
  if (view === "month") {
    first = startOfWeekDay(`${anchor.slice(0, 7)}-01`);
    count = 42;
  } else if (view === "week") {
    first = startOfWeekDay(anchor);
    count = 7;
  } else if (view === "day") {
    first = anchor;
    count = 1;
  } else {
    first = anchor;
    count = AGENDA_DAYS;
  }
  return Array.from({ length: count }, (_, index) => addDays(first, index));
}

/**
 * API range of a view: one extra day on each side, so timed items near midnight (Luxembourg is UTC+1/+2)
 * and all-day items (00:00 UTC) of the first/last day are always fetched. Month = 44 days ≤ 92.
 */
export function fetchRange(view: CalendarView, anchor: string): { from: string; to: string } {
  const days = visibleDays(view, anchor);
  return { from: dayDate(addDays(days[0], -1)).toISOString(), to: dayDate(addDays(days[days.length - 1], 2)).toISOString() };
}

/** Anchor of the previous/next period. */
export function shiftAnchor(view: CalendarView, anchor: string, direction: 1 | -1): string {
  if (view === "month") {
    const [year, month] = anchor.split("-").map(Number);
    const target = new Date(Date.UTC(year, month - 1 + direction, 1));
    return target.toISOString().slice(0, 10);
  }
  if (view === "week") return addDays(anchor, 7 * direction);
  if (view === "day") return addDays(anchor, direction);
  return addDays(anchor, AGENDA_DAYS * direction);
}

/** Every day an item covers (all-day: UTC dates start…end inclusive; timed: Luxembourg days). Capped at 92. */
export function itemDays(item: CalendarViewItem): string[] {
  const start = new Date(item.start);
  const end = new Date(item.end);
  if (Number.isNaN(start.getTime())) return [];
  const first = item.allDay ? start.toISOString().slice(0, 10) : zonedDay(start);
  let last = Number.isNaN(end.getTime()) ? first : item.allDay ? end.toISOString().slice(0, 10) : zonedDay(new Date(Math.max(start.getTime(), end.getTime() - 1)));
  if (last < first) last = first;
  const days: string[] = [];
  for (let day = first; day <= last && days.length < 92; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Items per visible day, in feed order (already sorted by start). */
export function itemsByDay<T extends CalendarViewItem>(items: readonly T[], days: readonly string[]): Map<string, T[]> {
  const map = new Map<string, T[]>(days.map((day) => [day, [] as T[]]));
  for (const item of items) {
    for (const day of itemDays(item)) map.get(day)?.push(item);
  }
  return map;
}

/**
 * Position of a timed item in the hourly grid of one day, in hours from GRID_START_HOUR (clamped to 07:00–20:00).
 * QA A-08: the height is the real duration; `minHours` only keeps a very short (or zero-length) item readable, it
 * no longer stretches every item to 30 minutes.
 */
export function gridPosition(item: CalendarViewItem, day: string, minHours = 0): { top: number; height: number } | null {
  if (item.allDay) return null;
  const start = new Date(item.start);
  const end = new Date(item.end);
  const dayStart = zonedWallTimeToUtc(day, `${pad(GRID_START_HOUR)}:00`).getTime();
  const dayEnd = zonedWallTimeToUtc(day, `${pad(GRID_END_HOUR)}:00`).getTime();
  const span = GRID_END_HOUR - GRID_START_HOUR;
  const endTime = Math.max(end.getTime(), start.getTime());
  if (endTime <= dayStart && start.getTime() < dayStart) return { top: 0, height: Math.max(minHours, 0.5) };
  if (start.getTime() >= dayEnd) {
    // Outside 07:00–20:00: pin to the nearest edge so it is still visible.
    const height = Math.max(minHours, 0.5);
    return { top: span - height, height };
  }
  const from = Math.max(start.getTime(), dayStart);
  const to = Math.min(endTime, dayEnd);
  const top = (from - dayStart) / 3_600_000;
  const height = Math.max(minHours, (to - from) / 3_600_000);
  // A minimum height near 20:00 grows upwards instead of leaving the grid.
  return { top: Math.min(top, span - height), height };
}

export type TimedLayout<T> = { item: T; top: number; height: number; column: number; columns: number };

/**
 * QA A-06: side-by-side layout of one day's timed items. Items share the width only when they really overlap on
 * screen (their drawn boxes, minimum height included, so two short items never cover each other — A-08); a group
 * of overlapping items gets as many columns as it needs and every item of the group the same width. An item that
 * overlaps nothing takes the full width.
 */
export function layoutTimedItems<T extends CalendarViewItem>(items: readonly T[], day: string, minHours = 0): TimedLayout<T>[] {
  const placed = items
    .map((item) => ({ item, position: gridPosition(item, day, minHours) }))
    .filter((entry): entry is { item: T; position: { top: number; height: number } } => entry.position !== null)
    .map(({ item, position }) => ({ item, top: position.top, height: position.height, column: 0, columns: 1 }))
    .sort((a, b) => a.top - b.top || b.height - a.height);

  const result: TimedLayout<T>[] = [];
  let group: TimedLayout<T>[] = [];
  let columnEnds: number[] = [];
  let groupBottom = -Infinity;
  const EPSILON = 1e-9;
  const closeGroup = () => {
    for (const entry of group) entry.columns = columnEnds.length;
    result.push(...group);
    group = [];
    columnEnds = [];
  };
  for (const entry of placed) {
    if (group.length > 0 && entry.top >= groupBottom - EPSILON) closeGroup();
    let column = columnEnds.findIndex((bottom) => bottom <= entry.top + EPSILON);
    if (column === -1) column = columnEnds.length;
    columnEnds[column] = entry.top + entry.height;
    entry.column = column;
    group.push(entry);
    groupBottom = group.length === 1 ? entry.top + entry.height : Math.max(groupBottom, entry.top + entry.height);
  }
  if (group.length > 0) closeGroup();
  return result;
}

/** Grid hours 07…19 (each row is one hour; the 20:00 line closes the grid). */
export function gridHours(): number[] {
  return Array.from({ length: GRID_END_HOUR - GRID_START_HOUR }, (_, index) => GRID_START_HOUR + index);
}
