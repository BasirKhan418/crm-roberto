/**
 * M05/B5 (T1): reminder maths. sendAt = Luxembourg wall time − offset across both DST weekends (29 Mar / 25 Oct
 * 2026), past instants skipped, dedupe keys, absent-day skipping (half days kept), inactive rules, SMS gating,
 * offsets normalisation, retry decision, SMS provider, rule validators, the test-only `asOf` of the dispatcher.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assignmentDedupeKey,
  checklistDedupeKey,
  DEFAULT_REMINDER_RULES,
  fullAbsentDays,
  normalizeOffsets,
  planAssignmentReminders,
  reminderSendAt,
  retryDecision,
  type ReminderRuleValue,
} from "@/lib/reminders/constants";
import { dispatcherNow, readCronSecret } from "@/lib/reminders/http";
import { getSmsProvider } from "@/lib/sms/provider";
import { putProjectReminderRulesSchema, putReminderRulesSchema, reminderRuleSchema } from "@/validators/reminder.schema";

const start: ReminderRuleValue = { ...DEFAULT_REMINDER_RULES.assignment_start };
const departure: ReminderRuleValue = { ...DEFAULT_REMINDER_RULES.assignment_departure, isActive: true, offsetsMinutes: [30], channels: ["push"] };
const assignment = { id: "a1", startDay: "2026-12-07", endDay: "2026-12-08", startTime: "07:30", departureTime: "06:45" };

describe("reminderSendAt (Europe/Luxembourg)", () => {
  it.each([
    ["winter (CET, UTC+1)", "2026-12-07", "07:30", 60, "2026-12-07T05:30:00.000Z"],
    ["summer (CEST, UTC+2)", "2026-07-07", "07:30", 60, "2026-07-07T04:30:00.000Z"],
    ["day before spring DST", "2026-03-28", "07:30", 60, "2026-03-28T05:30:00.000Z"],
    ["spring DST day (29 Mar)", "2026-03-29", "07:30", 60, "2026-03-29T04:30:00.000Z"],
    // Offsets are durations: 24 h before 07:30 CEST is 06:30 CET the day before (05:30Z), not 07:30 local.
    ["spring DST, 1 day before crosses the change", "2026-03-29", "07:30", 1440, "2026-03-28T05:30:00.000Z"],
    ["day before autumn DST", "2026-10-24", "07:30", 120, "2026-10-24T03:30:00.000Z"],
    ["autumn DST day (25 Oct)", "2026-10-25", "07:30", 120, "2026-10-25T04:30:00.000Z"],
    ["midnight start, 5 minutes before", "2026-12-07", "00:00", 5, "2026-12-06T22:55:00.000Z"],
    ["two days before", "2026-12-07", "07:30", 2880, "2026-12-05T06:30:00.000Z"],
  ])("%s", (_label, day, time, offset, expected) => {
    expect(reminderSendAt(day, time, offset).toISOString()).toBe(expected);
  });
});

describe("planAssignmentReminders", () => {
  const now = new Date("2026-12-01T00:00:00.000Z");

  it("plans every day × offset × channel of the start rule (departure inactive by default)", () => {
    const planned = planAssignmentReminders({ assignment, rules: { assignment_start: start, assignment_departure: DEFAULT_REMINDER_RULES.assignment_departure }, absentDays: new Set(), now, smsAllowed: false });
    expect(planned.map((item) => item.dedupeKey)).toEqual([
      "assign:a1:start:-120:push:2026-12-07",
      "assign:a1:start:-120:email:2026-12-07",
      "assign:a1:start:-60:push:2026-12-07",
      "assign:a1:start:-60:email:2026-12-07",
      "assign:a1:start:-120:push:2026-12-08",
      "assign:a1:start:-120:email:2026-12-08",
      "assign:a1:start:-60:push:2026-12-08",
      "assign:a1:start:-60:email:2026-12-08",
    ]);
    expect(planned[0].sendAt.toISOString()).toBe("2026-12-07T04:30:00.000Z");
  });

  it("adds departure reminders from the departure time when the rule is active", () => {
    const planned = planAssignmentReminders({ assignment, rules: { assignment_departure: departure }, absentDays: new Set(), now, smsAllowed: false });
    expect(planned.map((item) => `${item.dedupeKey}@${item.sendAt.toISOString()}`)).toEqual([
      "assign:a1:departure:-30:push:2026-12-07@2026-12-07T05:15:00.000Z",
      "assign:a1:departure:-30:push:2026-12-08@2026-12-08T05:15:00.000Z",
    ]);
  });

  it("skips past instants (only the 60-minute reminder of today is still ahead)", () => {
    const planned = planAssignmentReminders({ assignment, rules: { assignment_start: start }, absentDays: new Set(), now: new Date("2026-12-07T05:00:00.000Z"), smsAllowed: false });
    expect(planned.map((item) => item.dedupeKey)).toEqual([
      "assign:a1:start:-60:push:2026-12-07",
      "assign:a1:start:-60:email:2026-12-07",
      "assign:a1:start:-120:push:2026-12-08",
      "assign:a1:start:-120:email:2026-12-08",
      "assign:a1:start:-60:push:2026-12-08",
      "assign:a1:start:-60:email:2026-12-08",
    ]);
    // Exactly "now" is past too.
    const atNow = planAssignmentReminders({ assignment, rules: { assignment_start: start }, absentDays: new Set(), now: new Date("2026-12-07T05:30:00.000Z"), smsAllowed: false });
    expect(atNow.some((item) => item.dedupeKey === "assign:a1:start:-60:push:2026-12-07")).toBe(false);
  });

  it("skips absent days", () => {
    const planned = planAssignmentReminders({ assignment, rules: { assignment_start: start }, absentDays: new Set(["2026-12-07"]), now, smsAllowed: false });
    expect(new Set(planned.map((item) => item.day))).toEqual(new Set(["2026-12-08"]));
  });

  it("plans nothing without a time, for an inactive rule or without rules", () => {
    expect(planAssignmentReminders({ assignment: { ...assignment, startTime: null, departureTime: null }, rules: { assignment_start: start, assignment_departure: departure }, absentDays: new Set(), now, smsAllowed: true })).toEqual([]);
    expect(planAssignmentReminders({ assignment, rules: { assignment_start: { ...start, isActive: false } }, absentDays: new Set(), now, smsAllowed: true })).toEqual([]);
    expect(planAssignmentReminders({ assignment, rules: {}, absentDays: new Set(), now, smsAllowed: true })).toEqual([]);
  });

  it("keeps SMS only when the company allows it", () => {
    const rules = { assignment_start: { ...start, offsetsMinutes: [60], channels: ["sms", "push"] as ReminderRuleValue["channels"] } };
    const one = { ...assignment, endDay: assignment.startDay };
    expect(planAssignmentReminders({ assignment: one, rules, absentDays: new Set(), now, smsAllowed: false }).map((item) => item.channel)).toEqual(["push"]);
    expect(planAssignmentReminders({ assignment: one, rules, absentDays: new Set(), now, smsAllowed: true }).map((item) => item.channel)).toEqual(["sms", "push"]);
  });

  it("keys are stable and distinct per assignment, event, offset, channel and day", () => {
    expect(assignmentDedupeKey("x", "assignment_start", 60, "push", "2026-12-02")).toBe("assign:x:start:-60:push:2026-12-02");
    expect(assignmentDedupeKey("x", "assignment_departure", 60, "push", "2026-12-02")).toBe("assign:x:departure:-60:push:2026-12-02");
    expect(checklistDedupeKey("p", "2026-12-02", 60, "email", "u")).toBe("checklist:p:2026-12-02:-60:email:u");
    const planned = planAssignmentReminders({ assignment, rules: { assignment_start: start, assignment_departure: departure }, absentDays: new Set(), now, smsAllowed: true });
    expect(new Set(planned.map((item) => item.dedupeKey)).size).toBe(planned.length);
  });
});

describe("fullAbsentDays", () => {
  it.each([
    [{ startDay: "2026-12-07", endDay: "2026-12-09" }, ["2026-12-07", "2026-12-08", "2026-12-09"]],
    [{ startDay: "2026-12-07", endDay: "2026-12-09", halfDayStart: true }, ["2026-12-08", "2026-12-09"]],
    [{ startDay: "2026-12-07", endDay: "2026-12-09", halfDayEnd: true }, ["2026-12-07", "2026-12-08"]],
    [{ startDay: "2026-12-08", endDay: "2026-12-08", halfDayStart: true }, []],
    [{ startDay: "2026-12-01", endDay: "2026-12-31" }, ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]],
  ])("%j", (absence, expected) => {
    expect(fullAbsentDays(absence, "2026-12-07", "2026-12-10")).toEqual(expected);
  });
});

describe("offsets, retries", () => {
  it("normalises offsets: integers 5..2880, unique, largest first", () => {
    expect(normalizeOffsets([60, 120, 60, 4, 2881, 30.5, 5, 2880])).toEqual([2880, 120, 60, 5]);
  });

  it("retries after 5 minutes until the 3rd attempt, then fails", () => {
    const now = new Date("2026-12-07T05:00:00.000Z");
    expect(retryDecision(1, now)).toEqual({ status: "pending", sendAt: new Date("2026-12-07T05:05:00.000Z") });
    expect(retryDecision(2, now)).toEqual({ status: "pending", sendAt: new Date("2026-12-07T05:05:00.000Z") });
    expect(retryDecision(3, now)).toEqual({ status: "failed" });
  });
});

describe("validators", () => {
  const valid = { event: "assignment_start", offsetsMinutes: [60, 120, 60], channels: ["push", "email", "push"], recipients: "assignees", isActive: true };

  it("normalises offsets and channels and drops unknown keys", () => {
    expect(reminderRuleSchema.parse({ ...valid, companyId: "x", projectId: "y" })).toEqual({ ...valid, offsetsMinutes: [120, 60], channels: ["push", "email"] });
  });

  it.each([
    ["offset below 5", { ...valid, offsetsMinutes: [4] }, "offsetsMinutes.0"],
    ["offset above 2 days", { ...valid, offsetsMinutes: [2881] }, "offsetsMinutes.0"],
    ["decimal offset", { ...valid, offsetsMinutes: [30.5] }, "offsetsMinutes.0"],
    ["no offset", { ...valid, offsetsMinutes: [] }, "offsetsMinutes"],
    ["7 offsets", { ...valid, offsetsMinutes: [5, 10, 15, 20, 25, 30, 35] }, "offsetsMinutes"],
    ["no channel", { ...valid, channels: [] }, "channels"],
    ["unknown channel", { ...valid, channels: ["fax"] }, "channels.0"],
    ["task_due is not configurable", { ...valid, event: "task_due" }, "event"],
    ["unknown recipients", { ...valid, recipients: "everyone" }, "recipients"],
  ])("refuses %s", (_label, body, path) => {
    const result = reminderRuleSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toContain(path);
  });

  it("refuses the same event twice and an empty list", () => {
    expect(putReminderRulesSchema.safeParse({ rules: [valid, valid] }).success).toBe(false);
    expect(putReminderRulesSchema.safeParse({ rules: [] }).success).toBe(false);
  });

  it("project overrides accept {event, inherit: true}", () => {
    expect(putProjectReminderRulesSchema.parse({ rules: [{ event: "checklist_incomplete", inherit: true }, valid] }).rules).toHaveLength(2);
  });
});

describe("SMS provider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is disabled by default and never throws", async () => {
    expect(getSmsProvider({}).name).toBe("disabled");
    expect(await getSmsProvider({ SMS_PROVIDER: "http", SMS_HTTP_URL: "http://insecure.test" }).send("+352621000111", "x")).toEqual({ ok: false, error: "sms_disabled" });
  });

  it("http: posts {to, text, from} with the bearer token and returns the gateway id", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sid: "SM123" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = getSmsProvider({ SMS_PROVIDER: "http", SMS_HTTP_URL: "https://sms.example.test/send", SMS_HTTP_TOKEN: "tok", SMS_HTTP_FROM: "ROBY" });
    expect(await provider.send("+352621000111", "y".repeat(400))).toEqual({ ok: true, id: "SM123" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://sms.example.test/send");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(String(init.body))).toEqual({ to: "+352621000111", text: "y".repeat(300), from: "ROBY" });
  });

  it.each([
    ["an HTTP error", async () => new Response("no", { status: 502 }), "sms_http_502"],
    ["an answer without id", async () => new Response("{}", { status: 200 }), "sms_http_no_id"],
    ["a network error", async () => Promise.reject(new Error("ECONNRESET")), "sms_http_error"],
  ])("http: %s → error, no throw", async (_label, implementation, error) => {
    vi.stubGlobal("fetch", vi.fn(implementation));
    const provider = getSmsProvider({ SMS_PROVIDER: "http", SMS_HTTP_URL: "https://sms.example.test/send" });
    expect(await provider.send("+352621000111", "x")).toEqual({ ok: false, error });
  });
});

describe("cron helpers", () => {
  const now = new Date("2026-12-07T05:00:00.000Z");
  it("asOf overrides the dispatcher clock only when NODE_ENV=test", () => {
    expect(dispatcherNow("2026-12-07T06:30:00.000Z", now, "test").toISOString()).toBe("2026-12-07T06:30:00.000Z");
    expect(dispatcherNow("2026-12-07T06:30:00.000Z", now, "production")).toBe(now);
    expect(dispatcherNow("2026-12-07T06:30:00.000Z", now, "development")).toBe(now);
    expect(dispatcherNow("not-a-date", now, "test")).toBe(now);
    expect(dispatcherNow(null, now, "test")).toBe(now);
  });

  it("reads the secret from x-cron-secret or a Bearer header", () => {
    expect(readCronSecret(new Headers({ "x-cron-secret": " s1 " }))).toBe("s1");
    expect(readCronSecret(new Headers({ authorization: "Bearer s2" }))).toBe("s2");
    expect(readCronSecret(new Headers({ authorization: "Basic s3" }))).toBe("");
    expect(readCronSecret(new Headers())).toBe("");
  });
});
