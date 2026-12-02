/**
 * M05/T1: reminder maths edge cases on top of reminders.test.ts (01-TESTING-STRATEGY §4.1): sendAt across the 2026,
 * 2027 and 2028 DST weekends (last Sunday of March / October, Europe/Luxembourg), wall times inside the spring gap and
 * the autumn overlap, leap day, month and year boundaries; dedupe determinism and uniqueness over a 366-day assignment
 * (M05-D4 cap); empty offsets / channels; fullAbsentDays windows; retry boundaries; event guard; runAfterResponse
 * never throwing; push allow-list look-alikes.
 */
import { describe, expect, it, vi } from "vitest";

import { isAllowedPushEndpoint } from "@/lib/push/constants";
import {
  DEFAULT_REMINDER_RULES,
  DISPATCH_MAX_ATTEMPTS,
  fullAbsentDays,
  isSiteReminderEvent,
  normalizeOffsets,
  planAssignmentReminders,
  reminderSendAt,
  retryDecision,
  type ReminderRuleValue,
} from "@/lib/reminders/constants";
import { runAfterResponse } from "@/lib/reminders/http";

const start: ReminderRuleValue = { ...DEFAULT_REMINDER_RULES.assignment_start }; // 120 + 60 min, push + email

describe("reminderSendAt: calendar edges", () => {
  it.each([
    // Last Sunday of March / October: 2026-03-29, 2026-10-25, 2027-03-28, 2027-10-31, 2028-03-26, 2028-10-29.
    ["spring DST 2027, 07:30 CEST", "2027-03-28", "07:30", 60, "2027-03-28T04:30:00.000Z"],
    ["autumn DST 2027, 07:30 CET", "2027-10-31", "07:30", 60, "2027-10-31T05:30:00.000Z"],
    ["spring DST 2028, 1 day before crosses the change", "2028-03-26", "07:30", 1440, "2028-03-25T05:30:00.000Z"],
    // 07:30 CET = 06:30Z; 48 h earlier is 06:30Z = 08:30 CEST on the Saturday (durations, not wall times).
    ["autumn DST 2028, 2 days before crosses the change", "2028-10-30", "07:30", 2880, "2028-10-28T06:30:00.000Z"],
    ["autumn DST 2026, 1 day before (CET day, CEST eve)", "2026-10-26", "07:30", 1440, "2026-10-25T06:30:00.000Z"],
    ["leap day", "2028-02-29", "07:30", 60, "2028-02-29T05:30:00.000Z"],
    ["1 March after a leap day, 1 day before = 29 Feb", "2028-03-01", "07:30", 1440, "2028-02-29T06:30:00.000Z"],
    ["1 March of a common year, 1 day before = 28 Feb", "2027-03-01", "07:30", 1440, "2027-02-28T06:30:00.000Z"],
    ["month boundary, 30 min before 00:10", "2026-12-01", "00:10", 30, "2026-11-30T22:40:00.000Z"],
    ["year boundary, 1 h before 00:30 on New Year", "2027-01-01", "00:30", 60, "2026-12-31T22:30:00.000Z"],
    ["latest time, smallest offset", "2026-12-31", "23:59", 5, "2026-12-31T22:54:00.000Z"],
  ])("%s", (_label, day, time, offset, expected) => {
    expect(reminderSendAt(day, time, offset).toISOString()).toBe(expected);
  });

  it("a wall time inside the spring gap (02:30 on 28 Mar 2027 does not exist) resolves to one of the two neighbouring instants", () => {
    // 02:30 CET would be 01:30Z, 02:30 CEST would be 00:30Z; either is acceptable, a NaN or a day shift is not.
    expect(["2027-03-28T00:30:00.000Z", "2027-03-28T01:30:00.000Z"]).toContain(reminderSendAt("2027-03-28", "02:30", 0).toISOString());
  });

  it("a wall time inside the autumn overlap (02:30 on 25 Oct 2026 happens twice) resolves to one of its two instants", () => {
    expect(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]).toContain(reminderSendAt("2026-10-25", "02:30", 0).toISOString());
  });

  it("offsets are exact durations: consecutive offsets are exactly their difference apart, even across a DST change", () => {
    for (const day of ["2026-03-29", "2026-10-25", "2027-03-28"]) {
      const at = (offset: number) => reminderSendAt(day, "07:30", offset).getTime();
      expect(at(60) - at(120)).toBe(60 * 60_000);
      expect(at(5) - at(2880)).toBe((2880 - 5) * 60_000);
    }
  });
});

describe("planAssignmentReminders: edges", () => {
  const now = new Date("2027-12-01T00:00:00.000Z");
  const longest = { id: "a366", startDay: "2028-01-01", endDay: "2028-12-31", startTime: "07:30", departureTime: null };

  it("a 366-day assignment (the D4 cap, leap year) plans day × 2 offsets × 2 channels with unique keys", () => {
    const planned = planAssignmentReminders({ assignment: longest, rules: { assignment_start: start }, absentDays: new Set(), now, smsAllowed: false });
    expect(planned).toHaveLength(366 * 2 * 2);
    expect(new Set(planned.map((item) => item.dedupeKey)).size).toBe(planned.length);
    expect(planned.some((item) => item.day === "2028-02-29")).toBe(true);
    expect(planned[0].day).toBe("2028-01-01");
    expect(planned.at(-1)?.day).toBe("2028-12-31");
    // Reminders stay attached to their assignment day even when the instant is the evening before.
    const midnight = planAssignmentReminders({ assignment: { ...longest, startTime: "00:30", endDay: "2028-01-01" }, rules: { assignment_start: start }, absentDays: new Set(), now, smsAllowed: false });
    expect(midnight.every((item) => item.day === "2028-01-01")).toBe(true);
    expect(midnight[0].sendAt.toISOString()).toBe("2027-12-31T21:30:00.000Z");
  });

  it("is deterministic: planning the same input twice gives the same keys and instants (idempotent upserts)", () => {
    const params = { assignment: { ...longest, endDay: "2028-01-07" }, rules: { assignment_start: start }, absentDays: new Set(["2028-01-03"]), now, smsAllowed: true };
    const first = planAssignmentReminders(params);
    const second = planAssignmentReminders(params);
    expect(second.map((item) => [item.dedupeKey, item.sendAt.toISOString()])).toEqual(first.map((item) => [item.dedupeKey, item.sendAt.toISOString()]));
    expect(first.some((item) => item.day === "2028-01-03")).toBe(false);
  });

  it.each([
    ["no offsets", { ...start, offsetsMinutes: [] }],
    ["only invalid offsets", { ...start, offsetsMinutes: [0, -60, 3000, 12.5] }],
    ["no channels", { ...start, channels: [] }],
    ["SMS only, SMS not allowed", { ...start, channels: ["sms"] as ReminderRuleValue["channels"] }],
  ])("plans nothing with %s", (_label, rule) => {
    expect(planAssignmentReminders({ assignment: longest, rules: { assignment_start: rule }, absentDays: new Set(), now, smsAllowed: false })).toEqual([]);
  });

  it.each([["25:00"], ["7:30"], [""]])("ignores a malformed departure time %j (start reminders still planned)", (departureTime) => {
    const departure = { ...DEFAULT_REMINDER_RULES.assignment_departure, isActive: true };
    const planned = planAssignmentReminders({ assignment: { ...longest, endDay: "2028-01-01", departureTime }, rules: { assignment_start: start, assignment_departure: departure }, absentDays: new Set(), now, smsAllowed: false });
    expect(planned.map((item) => item.event)).toEqual(["assignment_start", "assignment_start", "assignment_start", "assignment_start"]);
  });

  it("an assignment whose end is before its start plans nothing; every day absent plans nothing", () => {
    expect(planAssignmentReminders({ assignment: { ...longest, endDay: "2027-12-31" }, rules: { assignment_start: start }, absentDays: new Set(), now, smsAllowed: false })).toEqual([]);
    const week = { ...longest, endDay: "2028-01-03" };
    expect(planAssignmentReminders({ assignment: week, rules: { assignment_start: start }, absentDays: new Set(["2028-01-01", "2028-01-02", "2028-01-03"]), now, smsAllowed: false })).toEqual([]);
  });

  it("a reminder exactly 1 ms in the future is kept", () => {
    const sendAt = reminderSendAt("2028-01-01", "07:30", 60);
    const planned = planAssignmentReminders({ assignment: { ...longest, endDay: "2028-01-01" }, rules: { assignment_start: start }, absentDays: new Set(), now: new Date(sendAt.getTime() - 1), smsAllowed: false });
    expect(planned.map((item) => item.dedupeKey)).toEqual(["assign:a366:start:-60:push:2028-01-01", "assign:a366:start:-60:email:2028-01-01"]);
  });
});

describe("fullAbsentDays: windows", () => {
  it.each([
    ["window before the absence", { startDay: "2028-03-01", endDay: "2028-03-05" }, "2028-02-01", "2028-02-29", []],
    ["window after the absence", { startDay: "2028-02-01", endDay: "2028-02-05" }, "2028-02-06", "2028-02-29", []],
    ["reversed window", { startDay: "2028-02-01", endDay: "2028-02-05" }, "2028-02-05", "2028-02-01", []],
    ["leap day inside", { startDay: "2028-02-28", endDay: "2028-03-01", halfDayEnd: true }, "2028-02-01", "2028-03-31", ["2028-02-28", "2028-02-29"]],
    ["year boundary", { startDay: "2026-12-31", endDay: "2027-01-01", halfDayStart: true }, "2026-12-01", "2027-01-31", ["2027-01-01"]],
    ["half days both ends of a 2-day absence", { startDay: "2026-12-07", endDay: "2026-12-08", halfDayStart: true, halfDayEnd: true }, "2026-12-01", "2026-12-31", []],
  ])("%s", (_label, absence, from, to, expected) => {
    expect(fullAbsentDays(absence, from, to)).toEqual(expected);
  });
});

describe("offsets, retries, events", () => {
  it.each([
    [[], []],
    [[Number.NaN, Number.POSITIVE_INFINITY, -5, 0], []],
    [[5, 2880], [2880, 5]],
    [[4.999, 5.0, 2880.0, 2880.001], [2880, 5]],
  ])("normalizeOffsets(%j) = %j", (input, expected) => {
    expect(normalizeOffsets(input)).toEqual(expected);
  });

  it.each([
    [0, "pending"],
    [DISPATCH_MAX_ATTEMPTS - 1, "pending"],
    [DISPATCH_MAX_ATTEMPTS, "failed"],
    [DISPATCH_MAX_ATTEMPTS + 5, "failed"],
  ])("retryDecision after %i attempt(s) → %s", (attempts, status) => {
    expect(retryDecision(attempts, new Date("2026-12-31T23:58:00.000Z")).status).toBe(status);
  });

  it("a retry 5 minutes before midnight on New Year's Eve lands in the new year", () => {
    expect(retryDecision(1, new Date("2026-12-31T23:58:00.000Z"))).toEqual({ status: "pending", sendAt: new Date("2027-01-01T00:03:00.000Z") });
  });

  it.each([
    ["assignment_start", true],
    ["assignment_departure", true],
    ["checklist_incomplete", true],
    ["task_due", false],
    ["", false],
    [null, false],
    [42, false],
  ])("isSiteReminderEvent(%j) = %s", (value, expected) => {
    expect(isSiteReminderEvent(value)).toBe(expected);
  });
});

describe("runAfterResponse outside a request scope", () => {
  it("runs the task inline", async () => {
    const task = vi.fn(async () => "done");
    await runAfterResponse("probe", task);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("never throws: a failing task is logged with its label", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(runAfterResponse("reschedule", async () => Promise.reject(new Error("boom")))).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith("[reschedule] background task failed", expect.any(Error));
    error.mockRestore();
  });
});

describe("push allow-list: more look-alikes", () => {
  it.each([
    ["deep sub-domain of a wildcard host", "https://a.b.notify.windows.com/w/?token=x", true],
    ["upper-case scheme", "HTTPS://fcm.googleapis.com/fcm/send/x", true],
    ["query and fragment", "https://web.push.apple.com/QGx1?x=1#y", true],
    ["trailing dot host", "https://fcm.googleapis.com./fcm/send/x", false],
    ["IDN homograph (Cyrillic о)", "https://fcm.googleapis.cоm/fcm/send/x", false],
    ["IPv4 host", "https://142.250.74.106/fcm/send/x", false],
    ["IPv6 host", "https://[::1]/fcm/send/x", false],
    ["wss scheme", "wss://fcm.googleapis.com/x", false],
    ["data URL", "data:text/plain,fcm.googleapis.com", false],
    ["host only in the path", "https://evil.test/fcm.googleapis.com", false],
    ["host only in the username", "https://fcm.googleapis.com@evil.test/x", false],
    ["exactly 1024 characters", `https://fcm.googleapis.com/${"a".repeat(1024 - "https://fcm.googleapis.com/".length)}`, true],
    ["1025 characters", `https://fcm.googleapis.com/${"a".repeat(1025 - "https://fcm.googleapis.com/".length)}`, false],
    ["null", null, false],
    ["undefined", undefined, false],
  ])("%s → %s", (_label, endpoint, expected) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(expected);
  });
});
