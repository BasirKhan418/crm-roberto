/** Human resources, second part (29 Dec 2026), pure rules: working time, overtime, public holidays, leave, payslips. */
import { describe, expect, it } from "vitest";

import { currentSalary } from "@/lib/hr/constants";
import { matchPayslip } from "@/lib/hr/payslip-match";
import { easterSunday, holidaySet, luxembourgHolidays } from "@/lib/hr/public-holidays";
import { companySchedule, expectedMinutes, formatMinutes, leaveDays, quarterHours, timeTotals, weeklyMinutes, workedMinutes } from "@/lib/hr/time";
import { employeeAdminSchema, paySchema, scheduleSchema, shiftSchema, timeRangeSchema } from "@/validators/hr.schema";

const NOW = new Date("2027-03-04T12:00:00Z"); // Thursday
const SCHEDULE = companySchedule({ workingDays: [1, 2, 3, 4, 5], dayStart: "08:00", dayEnd: "16:30" });
const NONE: ReadonlySet<string> = new Set();
const shift = (day: string, start: string, end: string | null, breakMinutes = 30) => ({ day, clockIn: `${day}T${start}:00Z`, clockOut: end ? `${day}T${end}:00Z` : null, breakMinutes });

describe("worked and expected hours", () => {
  it("takes the breaks out, a running one up to now", () => {
    expect(workedMinutes({ clockIn: "2027-03-04T07:00:00Z", clockOut: "2027-03-04T15:30:00Z", breaks: [{ start: "2027-03-04T11:00:00Z", end: "2027-03-04T11:45:00Z" }] }, NOW)).toBe(465);
    expect(workedMinutes({ clockIn: "2027-03-04T08:00:00Z", clockOut: null, breaks: [{ start: "2027-03-04T11:30:00Z", end: null }] }, NOW)).toBe(210);
  });

  it("expects the schedule, less absences and public holidays", () => {
    expect(weeklyMinutes(SCHEDULE)).toBe(40 * 60);
    expect(expectedMinutes(SCHEDULE, "2027-03-01", [], NONE)).toBe(480);
    expect(expectedMinutes(SCHEDULE, "2027-03-06", [], NONE)).toBe(0);
    expect(expectedMinutes(SCHEDULE, "2027-03-01", [], new Set(["2027-03-01"]))).toBe(0);
    expect(expectedMinutes(SCHEDULE, "2027-03-01", [{ startDate: "2027-03-01", endDate: "2027-03-02" }], NONE)).toBe(0);
    expect(expectedMinutes(SCHEDULE, "2027-03-02", [{ startDate: "2027-03-01", endDate: "2027-03-02", halfDayEnd: true }], NONE)).toBe(240);
  });

  it("counts overtime per day, and a day in progress is not a missing day", () => {
    const totals = timeTotals({ from: "2027-03-01", to: "2027-03-07", today: "2027-03-04", now: NOW, schedule: SCHEDULE, absences: [], holidays: NONE, shifts: [shift("2027-03-01", "07:00", "17:00"), shift("2027-03-02", "07:00", "13:30"), shift("2027-03-04", "07:00", null, 0)] });
    // Monday 9 h 30 (+1 h 30), Tuesday 6 h (−2 h), Wednesday nothing (−8 h), Thursday running (5 h, nothing expected yet).
    expect(totals).toMatchObject({ worked: 570 + 360 + 300, expected: 3 * 480, overtime: 90, difference: 90 - 120 - 480 });
  });

  it("expects nothing before the first and after the last day, and counts a worked Saturday as overtime", () => {
    const base = { from: "2027-02-22", to: "2027-02-28", today: "2027-03-04", now: NOW, schedule: SCHEDULE, absences: [], holidays: NONE };
    expect(timeTotals({ ...base, shifts: [], activeFrom: "2027-02-25" }).expected).toBe(2 * 480);
    expect(timeTotals({ ...base, shifts: [], activeTo: "2027-02-22" }).expected).toBe(480);
    expect(timeTotals({ ...base, shifts: [shift("2027-02-27", "08:00", "12:00", 0)], activeTo: "2027-02-21" }).overtime).toBe(240);
  });

  it("writes hours the way people read them, and quarters for the projects", () => {
    expect([formatMinutes(495), formatMinutes(-90), formatMinutes(0)]).toEqual(["8 h 15", "−1 h 30", "0 h 00"]);
    expect([quarterHours(3), quarterHours(67), quarterHours(480)]).toEqual([0.25, 1, 8]);
  });
});

describe("Luxembourg public holidays and leave", () => {
  it("knows Easter and the eleven legal days", () => {
    expect([easterSunday(2026), easterSunday(2027), easterSunday(2028)]).toEqual(["2026-04-05", "2027-03-28", "2028-04-16"]);
    expect(luxembourgHolidays(2026)).toEqual(["2026-01-01", "2026-04-06", "2026-05-01", "2026-05-09", "2026-05-14", "2026-05-25", "2026-06-23", "2026-08-15", "2026-11-01", "2026-12-25", "2026-12-26"]);
    expect(holidaySet("2026-12-20", "2027-01-05", true)).toEqual(new Set(["2026-12-25", "2026-12-26", "2027-01-01"]));
    expect(holidaySet("2026-12-20", "2027-01-05", false).size).toBe(0);
  });

  it("does not use a day of leave on a public holiday, and cuts at the year", () => {
    const holidays = holidaySet("2026-01-01", "2026-12-31", true);
    // Wed 23 Dec 2026 → Mon 4 Jan 2027: 23, 24, 28, 29, 30, 31 December (the 25th is a holiday, the 26th a Saturday).
    expect(leaveDays({ startDate: "2026-12-23", endDate: "2027-01-04" }, "2026-01-01", "2026-12-31", holidays)).toBe(6);
    expect(leaveDays({ startDate: "2026-06-22", endDate: "2026-06-22", halfDayStart: true }, "2026-01-01", "2026-12-31", holidays)).toBe(0.5);
    expect(leaveDays({ startDate: "2025-12-01", endDate: "2025-12-05" }, "2026-01-01", "2026-12-31", holidays)).toBe(0);
  });
});

describe("pay and payslips", () => {
  it("finds the salary in force", () => {
    const row = (startsOn: string, kind = "salary") => ({ kind, startsOn, endsOn: null, id: startsOn });
    expect(currentSalary([row("2025-01-01"), row("2026-06-01"), row("2027-05-01"), row("2027-01-01", "bonus")], "2027-03-04")?.id).toBe("2026-06-01");
    expect(currentSalary([row("2027-05-01")], "2027-03-04")).toBeNull();
  });

  it("matches a payslip by number or whole name, never by a guess", () => {
    const people = [
      { _id: "1", name: "Ana Costa", employeeNumber: "E-001" },
      { _id: "2", name: "Ana Maria Costa", employeeNumber: "E-002" },
      { _id: "3", name: "Jérôme Muller", employeeNumber: "12" },
      { _id: "4", name: "Paul", employeeNumber: "E-010" },
    ];
    expect(matchPayslip("2026-12_E-001.pdf", people)).toBe("1");
    expect(matchPayslip("e002 decembre.PDF", people)).toBe("2");
    expect(matchPayslip("Fiche Costa Ana.pdf", people)).toBe("1");
    expect(matchPayslip("Ana Maria Costa 12-2026.pdf", people)).toBe("2");
    expect(matchPayslip("JEROME_MULLER.pdf", people)).toBe("3");
    expect(matchPayslip("salaires-12-2026.pdf", people)).toBeNull();
    expect(matchPayslip("Paul.pdf", people)).toBeNull();
    expect(matchPayslip("E-001 E-002.pdf", people)).toBeNull();
  });
});

describe("input", () => {
  it("reads amounts as people type them, in cents", () => {
    const base = { kind: "salary", period: "month", startsOn: "2027-01-01" };
    expect([paySchema.parse({ ...base, amount: "3 250,50" }).amount, paySchema.parse({ ...base, amount: "3250.5" }).amount, paySchema.parse({ ...base, amount: 19.99 }).amount]).toEqual([325050, 325050, 1999]);
    for (const amount of ["", "abc", 0, -5]) expect(paySchema.safeParse({ ...base, amount }).success, String(amount)).toBe(false);
    expect(paySchema.safeParse({ ...base, amount: 10, kind: "bonus" }).success).toBe(false);
  });

  it("checks schedules, shifts, periods and bank accounts", () => {
    expect(scheduleSchema.safeParse({ schedule: [{ day: 1, start: "08:00", end: "08:20", breakMinutes: 30 }] }).success).toBe(false);
    expect(scheduleSchema.safeParse({ schedule: [{ day: 1, start: "08:00", end: "12:00" }, { day: 1, start: "13:00", end: "17:00" }] }).success).toBe(false);
    const shiftBody = { employeeId: "0123456789abcdef01234567", date: "2027-03-01" };
    expect(shiftSchema.safeParse({ ...shiftBody, start: "22:00", end: "06:00" }).success).toBe(true);
    expect(shiftSchema.safeParse({ ...shiftBody, start: "08:00", end: "08:00" }).success).toBe(false);
    expect(timeRangeSchema.safeParse({ from: "2027-01-01", to: "2027-12-31" }).success).toBe(false);
    expect(employeeAdminSchema.parse({ iban: "lu28 0019 4006 4475 0000", taxClass: "", taxRate: "" })).toEqual({ iban: "LU280019400644750000", taxClass: null, taxRate: null });
    expect(employeeAdminSchema.safeParse({ iban: "123" }).success).toBe(false);
  });
});
