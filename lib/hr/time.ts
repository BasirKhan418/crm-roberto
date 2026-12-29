/**
 * Human resources (29 Dec 2026): working time (pure, client-safe). A shift is one clock-in to clock-out with its breaks;
 * the hours expected come from the person's weekly schedule (else the company's), without absences and public holidays.
 * Overtime is counted per day: what was worked beyond the hours expected that day.
 *
 * `scheduledDay` is the only rule that decides whether a person works on a day. The hours expected, the leave days of
 * the Absences page, the HR file and the balances all go through it, so they always agree.
 */
import { addDays, weekdayIndex } from "@/lib/calendar/view";
import { DEFAULT_BREAK_MINUTES } from "@/lib/hr/constants";
import type { Holidays } from "@/lib/hr/public-holidays";
import { minutesOf, type PlanningSettings } from "@/lib/planning/resources";

/** ISO weekday (1 = Monday … 7 = Sunday). */
export type ScheduleDay = { day: number; start: string; end: string; breakMinutes: number };
export type ShiftTimes = { clockIn: string | Date; clockOut: string | Date | null; breaks?: Array<{ start: string | Date; end: string | Date | null }>; breakMinutes?: number };
export type AbsenceSpan = { startDate: string; endDate: string; halfDayStart?: boolean; halfDayEnd?: boolean };

const ms = (value: string | Date) => new Date(value).getTime();
const MINUTE = 60_000;

/** Total break of a shift; a break still running counts up to `now`. */
export function breakMinutesOf(shift: ShiftTimes, now: Date): number {
  const taken = (shift.breaks ?? []).reduce((sum, row) => sum + Math.max(0, (row.end ? ms(row.end) : now.getTime()) - ms(row.start)), 0);
  return Math.round(taken / MINUTE) + (shift.breakMinutes ?? 0);
}

/** Minutes worked, breaks taken out; an open shift counts up to `now`. */
export function workedMinutes(shift: ShiftTimes, now: Date): number {
  const end = shift.clockOut ? ms(shift.clockOut) : now.getTime();
  return Math.max(0, Math.round((end - ms(shift.clockIn)) / MINUTE) - breakMinutesOf(shift, now));
}

export function companySchedule(settings: Pick<PlanningSettings, "workingDays" | "dayStart" | "dayEnd">): ScheduleDay[] {
  return settings.workingDays.map((day) => ({ day, start: settings.dayStart, end: settings.dayEnd, breakMinutes: DEFAULT_BREAK_MINUTES }));
}

export function scheduledMinutes(row: ScheduleDay): number {
  const span = minutesOf(row.end) - minutesOf(row.start);
  return Number.isFinite(span) ? Math.max(0, span - row.breakMinutes) : 0;
}

export const weeklyMinutes = (schedule: readonly ScheduleDay[]) => schedule.reduce((sum, row) => sum + scheduledMinutes(row), 0);

/** The week of a person, the public holidays, and the days they belong to the company (null = no limit). */
export type WorkCalendar = { schedule: readonly ScheduleDay[]; holidays: Holidays; activeFrom?: string | null; activeTo?: string | null };

/** The working time of the person that day, or null: a day off in their week, a public holiday, or not (or no longer) employed. */
export function scheduledDay(calendar: WorkCalendar, day: string): ScheduleDay | null {
  if (calendar.holidays.has(day) || (calendar.activeFrom && day < calendar.activeFrom) || (calendar.activeTo && day > calendar.activeTo)) return null;
  return calendar.schedule.find((item) => item.day === weekdayIndex(day) + 1) ?? null;
}

const isHalfDay = (absence: AbsenceSpan, day: string) => Boolean((day === absence.startDate && absence.halfDayStart) || (day === absence.endDate && absence.halfDayEnd));

/** Hours expected on one day: the schedule, less an approved absence (a half day halves it) or a public holiday. */
export function expectedMinutes(calendar: WorkCalendar, day: string, absences: readonly AbsenceSpan[]): number {
  const row = scheduledDay(calendar, day);
  if (!row) return 0;
  const absence = absences.find((item) => item.startDate <= day && item.endDate >= day);
  const planned = scheduledMinutes(row);
  if (!absence) return planned;
  return isHalfDay(absence, day) ? Math.round(planned / 2) : 0;
}

export type DayTotal = { day: string; worked: number; expected: number; overtime: number };
/** `remaining`: what is left to work today, null once today is finished (or expects nothing, or is not in the period). */
export type TimeTotals = { worked: number; expected: number; overtime: number; difference: number; remaining: number | null; days: DayTotal[] };

/**
 * Totals from `from` to `to`: the only calculation, for « My HR space », the working hours of the staff and the export.
 * Expected hours run up to today included, whether the person has clocked in or not, so every screen shows the same
 * figure all day. The difference and the overtime only count finished days: a day in progress has hours left to work,
 * never missing hours (report of 29 Dec 2026, RH-02 and RH-05).
 */
export function timeTotals(params: WorkCalendar & { from: string; to: string; today: string; now: Date; shifts: ReadonlyArray<ShiftTimes & { day: string }>; absences: readonly AbsenceSpan[] }): TimeTotals {
  const byDay = new Map<string, Array<ShiftTimes & { day: string }>>();
  for (const shift of params.shifts) byDay.set(shift.day, [...(byDay.get(shift.day) ?? []), shift]);
  const days: DayTotal[] = [];
  let difference = 0;
  let remaining: number | null = null;
  for (let day = params.from; day <= params.to; day = addDays(day, 1)) {
    const shifts = byDay.get(day) ?? [];
    const worked = shifts.reduce((sum, shift) => sum + workedMinutes(shift, params.now), 0);
    const expected = day <= params.today ? expectedMinutes(params, day, params.absences) : 0;
    const finished = shifts.every((shift) => shift.clockOut) && (day < params.today || (day === params.today && shifts.length > 0));
    if (finished) difference += worked - expected;
    else if (day === params.today && expected > 0) remaining = Math.max(0, expected - worked);
    days.push({ day, worked, expected, overtime: finished ? Math.max(0, worked - expected) : 0 });
  }
  const sum = (key: "worked" | "expected" | "overtime") => days.reduce((total, row) => total + row[key], 0);
  return { worked: sum("worked"), expected: sum("expected"), overtime: sum("overtime"), difference, remaining, days };
}

/** The finished clock-ins of one day: first arrival, last departure, time worked. Null while clocked in, or without any. */
export function finishedDay(shifts: ReadonlyArray<{ day: string; clockIn: string; clockOut: string | null; start: string; end: string | null; workedMinutes: number }>, day: string): { start: string; end: string; worked: number } | null {
  const own = shifts.filter((shift) => shift.day === day).sort((a, b) => a.clockIn.localeCompare(b.clockIn));
  const last = own.at(-1);
  if (!last?.end || own.some((shift) => !shift.clockOut)) return null;
  return { start: own[0].start, end: last.end, worked: own.reduce((sum, shift) => sum + shift.workedMinutes, 0) };
}

/** Days an absence uses, all of it or its part inside `within`: the days the person would have worked, a half day for 0.5. */
export function leaveDays(absence: AbsenceSpan, calendar: WorkCalendar, within?: { from: string; to: string }): number {
  const start = within && absence.startDate < within.from ? within.from : absence.startDate;
  const end = within && absence.endDate > within.to ? within.to : absence.endDate;
  let total = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) if (scheduledDay(calendar, day)) total += isHalfDay(absence, day) ? 0.5 : 1;
  return total;
}

/** 495 → « 8 h 15 ». */
export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? "−" : "";
  const value = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(value / 60)} h ${String(value % 60).padStart(2, "0")}`;
}

