/**
 * Human resources (29 Dec 2026): working time (pure, client-safe). A shift is one clock-in to clock-out with its breaks;
 * the hours expected come from the person's weekly schedule (else the company's), without absences and public holidays.
 * Overtime is counted per day: what was worked beyond the hours expected that day.
 */
import { workingDays } from "@/lib/absences/rules";
import { addDays, weekdayIndex } from "@/lib/calendar/view";
import { DEFAULT_BREAK_MINUTES } from "@/lib/hr/constants";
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

/** Hours expected on one day: the schedule, less an approved absence (a half day halves it) or a public holiday. */
export function expectedMinutes(schedule: readonly ScheduleDay[], day: string, absences: readonly AbsenceSpan[], holidays: ReadonlySet<string>): number {
  const row = schedule.find((item) => item.day === weekdayIndex(day) + 1);
  if (!row || holidays.has(day)) return 0;
  const absence = absences.find((item) => item.startDate <= day && item.endDate >= day);
  const planned = scheduledMinutes(row);
  if (!absence) return planned;
  const half = (day === absence.startDate && absence.halfDayStart) || (day === absence.endDate && absence.halfDayEnd);
  return half ? Math.round(planned / 2) : 0;
}

export type DayTotal = { day: string; worked: number; expected: number; overtime: number };
export type TimeTotals = { worked: number; expected: number; overtime: number; difference: number; days: DayTotal[] };

/**
 * Totals from `from` to `to`. Expected hours stop at yesterday, or at today once a shift of today is closed: a day in
 * progress is not a missing day.
 */
export function timeTotals(params: { from: string; to: string; today: string; now: Date; schedule: readonly ScheduleDay[]; shifts: ReadonlyArray<ShiftTimes & { day: string }>; absences: readonly AbsenceSpan[]; holidays: ReadonlySet<string>; /** Days before the person started or after they left expect nothing. */ activeFrom?: string | null; activeTo?: string | null }): TimeTotals {
  const byDay = new Map<string, Array<ShiftTimes & { day: string }>>();
  for (const shift of params.shifts) byDay.set(shift.day, [...(byDay.get(shift.day) ?? []), shift]);
  const days: DayTotal[] = [];
  for (let day = params.from; day <= params.to; day = addDays(day, 1)) {
    const shifts = byDay.get(day) ?? [];
    const worked = shifts.reduce((sum, shift) => sum + workedMinutes(shift, params.now), 0);
    const counted = day < params.today || (day === params.today && shifts.some((shift) => shift.clockOut));
    const employed = (!params.activeFrom || day >= params.activeFrom) && (!params.activeTo || day <= params.activeTo);
    const expected = counted && employed ? expectedMinutes(params.schedule, day, params.absences, params.holidays) : 0;
    // A shift still running is not overtime yet unless the day expects nothing.
    days.push({ day, worked, expected, overtime: counted ? Math.max(0, worked - expected) : 0 });
  }
  const sum = (key: "worked" | "expected" | "overtime") => days.reduce((total, row) => total + row[key], 0);
  const counted = days.filter((row) => row.day < params.today || row.expected > 0 || row.overtime > 0);
  return { worked: sum("worked"), expected: sum("expected"), overtime: sum("overtime"), difference: counted.reduce((total, row) => total + row.worked - row.expected, 0), days };
}

/** Days of leave used by an absence inside [from, to]: working days, public holidays not counted. */
export function leaveDays(absence: AbsenceSpan, from: string, to: string, holidays: ReadonlySet<string>): number {
  if (absence.startDate > to || absence.endDate < from) return 0;
  const start = absence.startDate < from ? from : absence.startDate;
  const end = absence.endDate > to ? to : absence.endDate;
  let total = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (holidays.has(day)) continue;
    total += workingDays({ startDate: day, endDate: day, halfDayStart: (day === absence.startDate && absence.halfDayStart) || (day === absence.endDate && absence.halfDayEnd) });
  }
  return total;
}

/** 495 → « 8 h 15 ». */
export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? "−" : "";
  const value = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(value / 60)} h ${String(value % 60).padStart(2, "0")}`;
}

/** Minutes → hours of a project time entry: quarters of an hour, at least one. */
export const quarterHours = (minutes: number) => Math.max(0.25, Math.round(minutes / 15) / 4);
