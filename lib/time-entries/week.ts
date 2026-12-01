/**
 * M03/F6: pure helpers of the project Time tab (client-safe). One grid cell per day = the sum of the caller's
 * entries on that day. A cell is editable only when it maps to at most one editable entry (M03-D63):
 * none → POST, one editable → PATCH (DELETE at 0), several or a locked one → read-only.
 */
import { addDays, startOfWeekDay } from "@/lib/calendar/view";
import { isQuarterHours, MAX_DAY_HOURS, MAX_DAYS_AHEAD } from "@/lib/time-entries/rules";

export type WeekEntry = { _id: string; date: string; hours: number; editable: boolean; note?: string | null };

export type DayCell = {
  day: string;
  hours: number;
  /** new: no entry yet; single: one editable entry; locked: several entries, a non-editable one, or a future day. */
  mode: "new" | "single" | "locked";
  entryId: string | null;
  note: string | null;
};

export type CellOperation =
  | { kind: "create"; day: string; hours: number }
  | { kind: "update"; day: string; entryId: string; hours: number }
  | { kind: "delete"; day: string; entryId: string };

/** The 7 days (Mon–Sun) of the week containing `anchor`. */
export function weekDays(anchor: string): string[] {
  const monday = startOfWeekDay(anchor);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** Grid cells of a week from the caller's own entries. Days after today + 1 are locked (B6.2 rule). */
export function buildDayCells(days: readonly string[], entries: readonly WeekEntry[], today: string): DayCell[] {
  const lastAllowed = addDays(today, MAX_DAYS_AHEAD);
  return days.map((day) => {
    const own = entries.filter((entry) => entry.date === day);
    const hours = Math.round(own.reduce((sum, entry) => sum + entry.hours, 0) * 100) / 100;
    if (day > lastAllowed) return { day, hours, mode: "locked", entryId: null, note: null };
    if (own.length === 0) return { day, hours: 0, mode: "new", entryId: null, note: null };
    if (own.length === 1 && own[0].editable) return { day, hours, mode: "single", entryId: own[0]._id, note: own[0].note ?? null };
    return { day, hours, mode: "locked", entryId: null, note: null };
  });
}

/**
 * Parses a typed hours value: "7.5", "7,5" (French decimal comma) or "" (= 0). Returns null when it is not a
 * quarter-hour value between 0 and 24.
 */
export function parseHoursInput(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (text === "") return 0;
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > MAX_DAY_HOURS || !isQuarterHours(value)) return null;
  return value;
}

/** Stepper (+0.25 / −0.25), clamped to 0…24. */
export function stepHours(value: number, delta: number): number {
  const next = Math.round((value + delta) * 4) / 4;
  return Math.min(MAX_DAY_HOURS, Math.max(0, next));
}

/** Formats hours for an input (no trailing zeros; French decimal comma). */
export function formatHoursInput(value: number, locale: "en" | "fr"): string {
  if (!value) return "";
  const text = String(Math.round(value * 100) / 100);
  return locale === "fr" ? text.replace(".", ",") : text;
}

/**
 * Operations that turn the grid into the typed values. Unchanged and locked cells are skipped; `values` holds the
 * parsed hours per day (only the days the user touched).
 */
export function planWeekSave(cells: readonly DayCell[], values: Readonly<Record<string, number>>): CellOperation[] {
  const operations: CellOperation[] = [];
  for (const cell of cells) {
    if (!(cell.day in values) || cell.mode === "locked") continue;
    const hours = values[cell.day];
    if (hours === cell.hours) continue;
    if (cell.mode === "new") {
      if (hours > 0) operations.push({ kind: "create", day: cell.day, hours });
    } else if (cell.entryId) {
      operations.push(hours > 0 ? { kind: "update", day: cell.day, entryId: cell.entryId, hours } : { kind: "delete", day: cell.day, entryId: cell.entryId });
    }
  }
  return operations;
}
