/** Human resources, second part (29 Dec 2026), pure rules: working time, overtime, public holidays, leave, payslips. */
import { describe, expect, it } from "vitest";

import { currentSalary } from "@/lib/hr/constants";
import { employeeCountryCode, employeeCountryName, employeeCountryOptions, employeeCountryValue } from "@/lib/hr/countries";
import { closeNames, matchesSeveral, matchPayslip } from "@/lib/hr/payslip-match";
import { companyHolidays, easterSunday, luxembourgHolidays } from "@/lib/hr/public-holidays";
import { companySchedule, expectedMinutes, finishedDay, formatMinutes, leaveDays, timeTotals, weeklyMinutes, workedMinutes } from "@/lib/hr/time";
import { employeeAdminSchema, paySchema, scheduleSchema, shiftSchema, timeRangeSchema } from "@/validators/hr.schema";

const NOW = new Date("2027-03-04T12:00:00Z"); // Thursday
const SCHEDULE = companySchedule({ workingDays: [1, 2, 3, 4, 5], dayStart: "08:00", dayEnd: "16:30" });
const NONE = companyHolidays(false);
const WEEK = { schedule: SCHEDULE, holidays: NONE };
const shift = (day: string, start: string, end: string | null, breakMinutes = 30) => ({ day, clockIn: `${day}T${start}:00Z`, clockOut: end ? `${day}T${end}:00Z` : null, breakMinutes });

describe("worked and expected hours", () => {
  it("takes the breaks out, a running one up to now", () => {
    expect(workedMinutes({ clockIn: "2027-03-04T07:00:00Z", clockOut: "2027-03-04T15:30:00Z", breaks: [{ start: "2027-03-04T11:00:00Z", end: "2027-03-04T11:45:00Z" }] }, NOW)).toBe(465);
    expect(workedMinutes({ clockIn: "2027-03-04T08:00:00Z", clockOut: null, breaks: [{ start: "2027-03-04T11:30:00Z", end: null }] }, NOW)).toBe(210);
  });

  it("expects the schedule, less absences and public holidays", () => {
    expect(weeklyMinutes(SCHEDULE)).toBe(40 * 60);
    expect(expectedMinutes(WEEK, "2027-03-01", [])).toBe(480);
    expect(expectedMinutes(WEEK, "2027-03-06", [])).toBe(0);
    expect(expectedMinutes({ ...WEEK, holidays: companyHolidays(true) }, "2027-03-29", [])).toBe(0);
    expect(expectedMinutes(WEEK, "2027-03-01", [{ startDate: "2027-03-01", endDate: "2027-03-02" }])).toBe(0);
    expect(expectedMinutes(WEEK, "2027-03-02", [{ startDate: "2027-03-01", endDate: "2027-03-02", halfDayEnd: true }])).toBe(240);
  });

  it("counts overtime per day, and a day in progress has hours left, not missing hours", () => {
    const totals = timeTotals({ from: "2027-03-01", to: "2027-03-07", today: "2027-03-04", now: NOW, schedule: SCHEDULE, absences: [], holidays: NONE, shifts: [shift("2027-03-01", "07:00", "17:00"), shift("2027-03-02", "07:00", "13:30"), shift("2027-03-04", "07:00", null, 0)] });
    // Monday 9 h 30 (+1 h 30), Tuesday 6 h (−2 h), Wednesday nothing (−8 h), Thursday running: 5 h done, 3 h left.
    expect(totals).toMatchObject({ worked: 570 + 360 + 300, expected: 4 * 480, overtime: 90, difference: 90 - 120 - 480, remaining: 180 });
  });

  it("shows no negative difference on the first day, and the same planned hours before, during and after it", () => {
    const base = { from: "2027-03-01", to: "2027-03-07", today: "2027-03-04", now: NOW, schedule: SCHEDULE, absences: [], holidays: NONE, activeFrom: "2027-03-04" };
    expect(timeTotals({ ...base, shifts: [] })).toMatchObject({ expected: 480, difference: 0, remaining: 480 });
    expect(timeTotals({ ...base, shifts: [shift("2027-03-04", "12:00", null, 0)] })).toMatchObject({ worked: 0, expected: 480, difference: 0, remaining: 480 });
    // Left at noon, then back at work: the difference waits for the end of the day.
    expect(timeTotals({ ...base, shifts: [shift("2027-03-04", "07:00", "11:00", 0)] })).toMatchObject({ expected: 480, difference: -240, remaining: null });
    expect(timeTotals({ ...base, shifts: [shift("2027-03-04", "07:00", "11:00", 0), shift("2027-03-04", "11:30", null, 0)] })).toMatchObject({ expected: 480, difference: 0, remaining: 210 });
    // A Saturday expects nothing: nothing is left to work.
    expect(timeTotals({ ...base, today: "2027-03-06", shifts: [] }).remaining).toBeNull();
  });

  it("sums up a finished day: first arrival, last departure, breaks taken out", () => {
    const row = (clockIn: string, clockOut: string | null, worked: number) => ({ day: "2027-03-04", clockIn: `2027-03-04T${clockIn}:00Z`, clockOut: clockOut && `2027-03-04T${clockOut}:00Z`, start: clockIn, end: clockOut, workedMinutes: worked });
    expect(finishedDay([row("12:30", "16:00", 210), row("07:30", "12:00", 270)], "2027-03-04")).toEqual({ start: "07:30", end: "16:00", worked: 480 });
    expect(finishedDay([row("12:30", null, 5), row("07:30", "12:00", 270)], "2027-03-04")).toBeNull();
    expect(finishedDay([row("07:30", "12:00", 270)], "2027-03-05")).toBeNull();
  });

  it("expects nothing before the first and after the last day, and counts a worked Saturday as overtime", () => {
    const base = { from: "2027-02-22", to: "2027-02-28", today: "2027-03-04", now: NOW, schedule: SCHEDULE, absences: [], holidays: NONE };
    expect(timeTotals({ ...base, shifts: [], activeFrom: "2027-02-25" }).expected).toBe(2 * 480);
    expect(timeTotals({ ...base, shifts: [], activeTo: "2027-02-22" }).expected).toBe(480);
    expect(timeTotals({ ...base, shifts: [shift("2027-02-27", "08:00", "12:00", 0)], activeTo: "2027-02-21" }).overtime).toBe(240);
  });

  it("writes hours the way people read them, to the minute", () => {
    expect([formatMinutes(495), formatMinutes(-90), formatMinutes(0)]).toEqual(["8 h 15", "−1 h 30", "0 h 00"]);
  });
});

describe("Luxembourg public holidays and leave", () => {
  it("knows Easter and the eleven legal days", () => {
    expect([easterSunday(2026), easterSunday(2027), easterSunday(2028)]).toEqual(["2026-04-05", "2027-03-28", "2028-04-16"]);
    expect(luxembourgHolidays(2026)).toEqual(["2026-01-01", "2026-04-06", "2026-05-01", "2026-05-09", "2026-05-14", "2026-05-25", "2026-06-23", "2026-08-15", "2026-11-01", "2026-12-25", "2026-12-26"]);
    expect(["2026-12-24", "2026-12-25", "2027-01-01"].map((day) => companyHolidays(true).has(day))).toEqual([false, true, true]);
    expect(companyHolidays(false).has("2026-12-25")).toBe(false);
  });

  it("does not use a day of leave on a public holiday, and cuts at the year", () => {
    const calendar = { ...WEEK, holidays: companyHolidays(true) };
    const year = { from: "2026-01-01", to: "2026-12-31" };
    // Wed 23 Dec 2026 → Mon 4 Jan 2027: 23, 24, 28, 29, 30, 31 December (the 25th is a holiday, the 26th a Saturday).
    expect(leaveDays({ startDate: "2026-12-23", endDate: "2027-01-04" }, calendar, year)).toBe(6);
    expect(leaveDays({ startDate: "2026-06-22", endDate: "2026-06-22", halfDayStart: true }, calendar, year)).toBe(0.5);
    expect(leaveDays({ startDate: "2025-12-01", endDate: "2025-12-05" }, calendar, year)).toBe(0);
  });

  it("counts a part-time week and the last day in the company the same way for hours and for leave", () => {
    // Monday, Tuesday and Thursday; the last day is Thursday 1 April 2027 and Easter Monday is 29 March.
    const calendar = { schedule: SCHEDULE.filter((row) => [1, 2, 4].includes(row.day)), holidays: companyHolidays(true), activeTo: "2027-04-01" };
    const absence = { startDate: "2027-03-22", endDate: "2027-04-09" };
    expect(leaveDays(absence, calendar)).toBe(5);
    const days = Array.from({ length: 19 }, (_, index) => new Date(Date.parse("2027-03-22T00:00:00Z") + index * 86_400_000).toISOString().slice(0, 10));
    expect(days.filter((day) => expectedMinutes(calendar, day, []) > 0)).toHaveLength(5);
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

  it("warns about two people with the same or a similar name", () => {
    const people = [
      { _id: "1", name: "Ana Costa", employeeNumber: "E-001" },
      { _id: "2", name: "Ana Maria Costa", employeeNumber: "E-002" },
      { _id: "3", name: "João Silva", employeeNumber: "E-003" },
      { _id: "4", name: "Joao Silva", employeeNumber: "E-004" },
      { _id: "5", name: "Paul Costa", employeeNumber: "E-005" },
    ];
    expect([matchPayslip("Joao Silva.pdf", people), matchesSeveral("Joao Silva.pdf", people), matchesSeveral("Inconnu.pdf", people)]).toEqual([null, true, false]);
    expect(closeNames("Ana Costa.pdf", "1", people).map((row) => row._id)).toEqual(["2"]);
    // The number in the file name leaves no doubt, unless HR chose somebody else.
    expect(closeNames("E-001.pdf", "1", people)).toEqual([]);
    expect(closeNames("E-001.pdf", "2", people).map((row) => row._id)).toEqual(["1"]);
    expect(closeNames("Paul Costa.pdf", "5", people)).toEqual([]);
  });
});

describe("nationality and country lists", () => {
  it("read codes and names, keep any other text, and offer every country once", () => {
    expect(["lu", "Allemagne", "Germany", "cap-vert", "Portugaise", ""].map(employeeCountryCode)).toEqual(["LU", "DE", "DE", "CV", null, null]);
    expect([employeeCountryName("PT", "fr"), employeeCountryName("Allemagne", "en"), employeeCountryName("Portugaise", "fr"), employeeCountryName("", "fr")]).toEqual(["Portugal", "Germany", "Portugaise", null]);
    expect([employeeCountryValue("Luxembourg"), employeeCountryValue("Portugaise"), employeeCountryValue(null)]).toEqual(["LU", "Portugaise", ""]);
    const options = employeeCountryOptions("fr", "Portugaise");
    expect(options.slice(0, 3)).toEqual([{ value: "", label: "—" }, { value: "Portugaise", label: "Portugaise" }, { value: "LU", label: "Luxembourg" }]);
    expect(new Set(options.map((row) => row.value)).size).toBe(options.length);
    // Every code has a name: none is shown as two letters.
    expect(options.filter((row) => /^[A-Z]{2}$/.test(row.label))).toEqual([]);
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
