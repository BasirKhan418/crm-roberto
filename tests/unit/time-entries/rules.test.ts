/**
 * M03/B6: time-entry rules and validators: quarter hours, 0.25–24, real calendar days, "not after tomorrow"
 * (Europe/Luxembourg), the 7-day edit window and the 24 h day limit.
 */
import { describe, expect, it } from "vitest";

import {
  businessDay,
  dateToDay,
  dayToDate,
  exceedsDayLimit,
  isQuarterHours,
  isTooFarInFuture,
  isValidDayString,
  TIME_ENTRY_EDIT_WINDOW_MS,
  withinEditWindow,
} from "@/lib/time-entries/rules";
import { createTimeEntrySchema, timeEntryListQuerySchema, updateTimeEntrySchema } from "@/validators/time-entry.schema";

const PROJECT = "64b000000000000000000001";

describe("rules", () => {
  it.each([[0.25, true], [7.5, true], [24, true], [0.1, false], [1.3, false], [Number.NaN, false]])("isQuarterHours(%d) = %s", (value, ok) => {
    expect(isQuarterHours(value)).toBe(ok);
  });

  it.each([["2026-12-01", true], ["2024-02-29", true], ["2026-02-29", false], ["2026-13-01", false], ["01/12/2026", false], ["", false]])("isValidDayString(%s) = %s", (value, ok) => {
    expect(isValidDayString(value)).toBe(ok);
  });

  it("converts days to 00:00 UTC and back", () => {
    expect(dayToDate("2026-12-07").toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(dateToDay(new Date("2026-12-07T00:00:00.000Z"))).toBe("2026-12-07");
  });

  it("uses the Luxembourg calendar day (23:30 UTC on 1 Dec is already 2 Dec)", () => {
    const now = new Date("2026-12-01T23:30:00.000Z");
    expect(businessDay(now)).toBe("2026-12-02");
    expect(businessDay(now, 1)).toBe("2026-12-03");
    expect(isTooFarInFuture("2026-12-03", now)).toBe(false);
    expect(isTooFarInFuture("2026-12-04", now)).toBe(true);
  });

  it("allows changes within 7 days of creation only", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    expect(withinEditWindow(new Date(now.getTime() - TIME_ENTRY_EDIT_WINDOW_MS), now)).toBe(true);
    expect(withinEditWindow(new Date(now.getTime() - TIME_ENTRY_EDIT_WINDOW_MS - 1), now)).toBe(false);
    expect(withinEditWindow(null, now)).toBe(false);
  });

  it("caps a day at 24 h across entries", () => {
    expect(exceedsDayLimit(16, 8)).toBe(false);
    expect(exceedsDayLimit(16, 8.25)).toBe(true);
    expect(exceedsDayLimit(0, 24)).toBe(false);
  });
});

describe("validators", () => {
  it("accepts a valid entry and strips server-owned fields", () => {
    const parsed = createTimeEntrySchema.parse({ projectId: PROJECT, date: "2026-12-01", hours: "7.5", costRateSnapshot: 999, companyId: PROJECT, createdBy: PROJECT });
    expect(parsed).toEqual({ projectId: PROJECT, date: "2026-12-01", hours: 7.5 });
  });

  it.each([
    [{ hours: 0.2 }, "hours"],
    [{ hours: 24.25 }, "hours"],
    [{ hours: 1.1 }, "hours"],
    [{ date: "2026-02-30" }, "date"],
    [{ projectId: "x" }, "projectId"],
    [{ note: "x".repeat(501) }, "note"],
  ])("rejects %o on %s", (patch, field) => {
    const result = createTimeEntrySchema.safeParse({ projectId: PROJECT, date: "2026-12-01", hours: 1, ...patch });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((issue) => issue.path[0])).toContain(field);
  });

  it("requires at least one field on update", () => {
    expect(updateTimeEntrySchema.safeParse({}).success).toBe(false);
    expect(updateTimeEntrySchema.safeParse({ hours: 2 }).success).toBe(true);
  });

  it("clamps the list limit to 100 and checks the range order", () => {
    expect(timeEntryListQuerySchema.parse({ limit: "500" }).limit).toBe(100);
    expect(timeEntryListQuerySchema.safeParse({ from: "2026-12-02", to: "2026-12-01" }).success).toBe(false);
    expect(timeEntryListQuerySchema.parse({ userId: "me" }).userId).toBe("me");
  });
});
