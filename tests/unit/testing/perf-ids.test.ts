/**
 * M03/T7 (D69): the latency runner resolves placeholders in tests/perf/budgets.json paths.
 */
import { describe, expect, it } from "vitest";

import { luxembourgMonthRange, PERF_CYCLE_TASKS, PERF_ICS_TOKEN, PERF_RECORD_SETS, perfObjectIdHex, resolvePerfPath } from "@/tests/perf/perf-ids";

describe("luxembourgMonthRange", () => {
  it.each([
    ["2026-12-02T10:00:00.000Z", "2026-12-01", "2026-12-31"],
    // 23:30 UTC on 31 December is already 1 January in Luxembourg (UTC+1).
    ["2026-12-31T23:30:00.000Z", "2027-01-01", "2027-01-31"],
    // Leap year February; summer time (UTC+2) at the end of a month.
    ["2028-02-10T12:00:00.000Z", "2028-02-01", "2028-02-29"],
    ["2026-06-30T22:30:00.000Z", "2026-07-01", "2026-07-31"],
  ])("at %s the month is %s … %s", (now, from, to) => {
    expect(luxembourgMonthRange(new Date(now))).toEqual({ from, to });
  });
});

describe("resolvePerfPath", () => {
  const now = new Date("2026-12-02T10:00:00.000Z");

  it("replaces ids, the current month and the ICS token", () => {
    expect(resolvePerfPath("/api/projects/{{id:project:perf:0}}/summary", now)).toBe(`/api/projects/${perfObjectIdHex("project:perf:0")}/summary`);
    expect(resolvePerfPath("/api/calendar?from={{monthFrom}}&to={{monthTo}}", now)).toBe("/api/calendar?from=2026-12-01&to=2026-12-31");
    expect(resolvePerfPath("/api/calendar/ics/{{icsToken}}", now)).toBe(`/api/calendar/ics/${PERF_ICS_TOKEN}`);
  });

  it("keeps {{recordId}} for the cycle runner and leaves plain paths unchanged", () => {
    expect(resolvePerfPath("/api/tasks/{{recordId}}/status", now)).toBe("/api/tasks/{{recordId}}/status");
    expect(resolvePerfPath("/api/clients?page=1&limit=20", now)).toBe("/api/clients?page=1&limit=20");
  });

  it("throws on an unknown placeholder", () => {
    expect(() => resolvePerfPath("/api/{{nope}}", now)).toThrow("Unknown perf path placeholder {{nope}}");
  });
});

describe("perf record sets and token", () => {
  it("the ICS token has the real token length and the cycle sets are distinct ObjectId hex strings", () => {
    expect(PERF_ICS_TOKEN).toHaveLength(43);
    const tasks = PERF_RECORD_SETS.cycleTasks();
    expect(tasks).toHaveLength(PERF_CYCLE_TASKS);
    expect(new Set(tasks).size).toBe(PERF_CYCLE_TASKS);
    for (const id of tasks.slice(0, 5)) expect(id).toMatch(/^[0-9a-f]{24}$/);
  });
});
