import { describe, expect, it } from "vitest";

import {
  availabilityOn,
  buildPlanning,
  isProjectActive,
  isProjectLate,
  isProjectUpcoming,
  projectProgress,
  type PlanningAbsenceInput,
  type PlanningInput,
  type PlanningProjectInput,
} from "@/lib/planning/build-planning";
import { daysOverlap, daySpan, eachDay, isTimeString } from "@/lib/planning/constants";
import { bypassesCache, planningToday } from "@/lib/planning/http";

const project = (over: Partial<PlanningProjectInput> = {}): PlanningProjectInput => ({
  _id: "p1",
  number: "PRJ-2026-001",
  name: "Site",
  status: "in_progress",
  clientName: "Client",
  siteCity: "Luxembourg",
  supervisor: { id: "u0", name: "Sam" },
  startDate: "2026-12-01",
  endDate: "2026-12-31",
  ...over,
});

const absence = (over: Partial<PlanningAbsenceInput> = {}): PlanningAbsenceInput => ({
  _id: "a1",
  userId: "u1",
  type: "holiday",
  status: "approved",
  startDate: "2026-12-02",
  endDate: "2026-12-04",
  halfDayStart: false,
  halfDayEnd: false,
  ...over,
});

function input(over: Partial<PlanningInput> = {}): PlanningInput {
  return {
    from: "2026-11-30",
    to: "2026-12-06",
    granularity: "week",
    today: "2026-12-02",
    canViewFinancials: false,
    projects: [project()],
    assignments: [],
    absences: [],
    users: [{ _id: "u1", name: "Tom", jobTitle: "Mason" }],
    workItemProgress: [],
    ...over,
  };
}

describe("day helpers", () => {
  it.each([
    ["2026-12-01", "2026-12-01", 1],
    ["2026-12-01", "2026-12-07", 7],
    ["2026-11-28", "2026-12-03", 6],
    ["2026-12-30", "2027-01-02", 4],
    ["2028-02-28", "2028-03-01", 3],
    ["2026-12-02", "2026-12-01", 0],
  ])("daySpan(%s, %s) = %i", (from, to, span) => {
    expect(daySpan(from, to)).toBe(span);
    expect(eachDay(from, to)).toHaveLength(span);
  });

  it.each([
    // Europe/Luxembourg DST weekends: day strings never gain or lose a day.
    ["2026-10-19", "2026-10-25"],
    ["2026-10-25", "2026-10-31"],
    ["2026-03-23", "2026-03-29"],
    ["2026-03-29", "2026-04-04"],
  ])("a week over a DST change (%s → %s) has 7 consecutive day buckets", (from, to) => {
    const days = eachDay(from, to);
    expect(days).toHaveLength(7);
    expect(new Set(days).size).toBe(7);
    expect(days[0]).toBe(from);
    expect(days[6]).toBe(to);
  });

  it("lists month-boundary days in order", () => {
    expect(eachDay("2026-11-29", "2026-12-02")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(eachDay("2026-02-27", "2026-03-02")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
  });

  it.each([
    ["2026-12-01", "2026-12-03", "2026-12-03", "2026-12-05", true],
    ["2026-12-01", "2026-12-03", "2026-12-04", "2026-12-05", false],
    ["2026-12-05", "2026-12-06", "2026-12-01", "2026-12-04", false],
    ["2026-12-01", "2026-12-31", "2026-12-10", "2026-12-11", true],
  ])("daysOverlap(%s..%s, %s..%s) = %s", (a, b, c, d, result) => {
    expect(daysOverlap(a, b, c, d)).toBe(result);
  });

  it.each([["07:30", true], ["00:00", true], ["23:59", true], ["24:00", false], ["7:30", false], ["07:60", false], ["", false], [null, false]])("isTimeString(%s) = %s", (value, result) => {
    expect(isTimeString(value)).toBe(result);
  });
});

describe("projectProgress", () => {
  it("returns 0 without work items", () => {
    expect(projectProgress(undefined, true)).toBe(0);
    expect(projectProgress({ projectId: "p", count: 0, percentSum: 0, amount: 0, weightedAmount: 0 }, false)).toBe(0);
  });

  it("weights by contract amount with projectFinancials", () => {
    // 1 000 € at 100 % and 9 000 € at 0 % → 10 %.
    const progress = { projectId: "p", count: 2, percentSum: 100, amount: 100_000 + 900_000, weightedAmount: 100_000 * 100 };
    expect(projectProgress(progress, true)).toBe(10);
  });

  it("averages the items without projectFinancials (no amount can be inferred)", () => {
    const progress = { projectId: "p", count: 2, percentSum: 100, amount: 100_000 + 900_000, weightedAmount: 100_000 * 100 };
    expect(projectProgress(progress, false)).toBe(50);
  });

  it("falls back to the item average when the amounts are all zero", () => {
    expect(projectProgress({ projectId: "p", count: 4, percentSum: 150, amount: 0, weightedAmount: 0 }, true)).toBe(37.5);
  });

  it("rounds to two decimals (like the progress tab) and clamps to 0–100", () => {
    expect(projectProgress({ projectId: "p", count: 3, percentSum: 100, amount: 0, weightedAmount: 0 }, false)).toBe(33.33);
    expect(projectProgress({ projectId: "p", count: 1, percentSum: 140, amount: 0, weightedAmount: 0 }, false)).toBe(100);
  });
});

describe("active, upcoming and late", () => {
  it.each([
    [project(), true],
    [project({ status: "planned" }), true],
    [project({ status: "draft" }), false],
    [project({ status: "on_hold" }), false],
    [project({ status: "completed" }), false],
    [project({ startDate: null, endDate: null }), true],
    [project({ startDate: "2026-12-07", endDate: "2026-12-20" }), false],
    [project({ startDate: "2026-11-01", endDate: "2026-11-29" }), false],
    [project({ startDate: "2026-11-01", endDate: "2026-11-30" }), true],
    [project({ startDate: null, endDate: "2026-11-30" }), true],
  ])("active in 2026-11-30..2026-12-06: %o → %s", (row, result) => {
    expect(isProjectActive(row, "2026-11-30", "2026-12-06")).toBe(result);
  });

  it.each([
    [project({ startDate: "2026-12-07" }), true],
    [project({ startDate: "2026-12-30" }), true],
    [project({ startDate: "2026-12-31" }), false],
    [project({ startDate: "2026-12-07", status: "draft" }), false],
    [project({ startDate: null, endDate: null }), false],
    [project({ startDate: "2026-12-01" }), false],
  ])("upcoming from 2026-11-30 (30 days): %o → %s", (row, result) => {
    expect(isProjectUpcoming(row, "2026-11-30", "2026-12-06")).toBe(result);
  });

  it.each([
    ["2026-12-01", 50, "in_progress", true],
    ["2026-12-01", 100, "in_progress", false],
    ["2026-12-02", 0, "in_progress", false],
    ["2026-12-01", 0, "completed", false],
    ["2026-12-01", 0, "cancelled", false],
    [null, 0, "in_progress", false],
  ] as const)("end %s, progress %i, %s → late %s", (endDate, progress, status, result) => {
    expect(isProjectLate({ endDate, status }, progress, "2026-12-02")).toBe(result);
  });
});

describe("availabilityOn", () => {
  it("full-day approved absence → absent, whatever the assignment", () => {
    expect(availabilityOn("2026-12-03", [absence()], true)).toBe("absent");
  });

  it("half day at the start or end → partial; other days of the same absence → absent", () => {
    const half = absence({ halfDayStart: true, halfDayEnd: true });
    expect(availabilityOn("2026-12-02", [half], false)).toBe("partial");
    expect(availabilityOn("2026-12-03", [half], false)).toBe("absent");
    expect(availabilityOn("2026-12-04", [half], true)).toBe("partial");
  });

  it("a single half day (start = end) → partial", () => {
    expect(availabilityOn("2026-12-02", [absence({ endDate: "2026-12-02", halfDayStart: true })], false)).toBe("partial");
  });

  it("no absence → assigned or available", () => {
    expect(availabilityOn("2026-12-05", [absence()], true)).toBe("assigned");
    expect(availabilityOn("2026-12-05", [absence()], false)).toBe("available");
  });
});

describe("buildPlanning", () => {
  it("builds one bucket per day of the range", () => {
    const result = buildPlanning(input());
    expect(result.buckets.map((bucket) => bucket.start)).toEqual(eachDay("2026-11-30", "2026-12-06"));
    expect(result.buckets[0]).toEqual({ start: "2026-11-30", end: "2026-11-30", label: "2026-11-30" });
    expect(result.range).toEqual({ from: "2026-11-30", to: "2026-12-06", granularity: "week", today: "2026-12-02" });
  });

  it("builds a 42-day month grid across a month boundary", () => {
    const result = buildPlanning(input({ from: "2026-11-30", to: "2027-01-10", granularity: "month" }));
    expect(result.buckets).toHaveLength(42);
    expect(result.buckets.at(-1)?.start).toBe("2027-01-10");
  });

  it("counts distinct assigned people per project and day", () => {
    const result = buildPlanning(
      input({
        users: [
          { _id: "u1", name: "Tom", jobTitle: null },
          { _id: "u2", name: "Ann", jobTitle: null },
        ],
        assignments: [
          { _id: "s1", projectId: "p1", userId: "u1", role: "worker", startDate: "2026-12-01", endDate: "2026-12-02" },
          { _id: "s2", projectId: "p1", userId: "u1", role: "worker", startDate: "2026-12-02", endDate: "2026-12-03" },
          { _id: "s3", projectId: "p1", userId: "u2", role: "supervisor", startDate: "2026-12-02", endDate: "2026-12-02" },
        ],
      })
    );
    expect(result.projects[0].assignedCountByBucket).toEqual([0, 1, 2, 1, 0, 0, 0]);
    expect(result.people[0].assignmentsByBucket[2]).toEqual(["p1"]);
  });

  it("marks availability, absence type and status per person and day (pending never changes availability)", () => {
    const result = buildPlanning(
      input({
        assignments: [{ _id: "s1", projectId: "p1", userId: "u1", role: "worker", startDate: "2026-11-30", endDate: "2026-12-06" }],
        absences: [
          absence({ startDate: "2026-12-02", endDate: "2026-12-03", halfDayEnd: true }),
          absence({ _id: "a2", type: "training", status: "pending", startDate: "2026-12-05", endDate: "2026-12-05" }),
        ],
      })
    );
    const person = result.people[0];
    expect(person.availabilityByBucket).toEqual(["assigned", "assigned", "absent", "partial", "assigned", "assigned", "assigned"]);
    expect(person.absenceTypeByBucket).toEqual([null, null, "holiday", "holiday", null, "training", null]);
    expect(person.absenceStatusByBucket).toEqual([null, null, "approved", "approved", null, "pending", null]);
  });

  it("computes today's totals (absent wins over assigned)", () => {
    const result = buildPlanning(
      input({
        users: [
          { _id: "u1", name: "Tom", jobTitle: null },
          { _id: "u2", name: "Ann", jobTitle: null },
          { _id: "u3", name: "Bob", jobTitle: null },
          { _id: "u4", name: "Eve", jobTitle: null },
        ],
        projects: [project(), project({ _id: "p2", number: "PRJ-2026-002", startDate: "2026-12-20", endDate: "2027-01-31" })],
        assignments: [
          { _id: "s1", projectId: "p1", userId: "u1", role: "worker", startDate: "2026-12-02", endDate: "2026-12-02" },
          { _id: "s2", projectId: "p1", userId: "u2", role: "worker", startDate: "2026-12-02", endDate: "2026-12-02" },
        ],
        absences: [absence({ userId: "u2" }), absence({ _id: "a3", userId: "u3", startDate: "2026-12-02", endDate: "2026-12-02", halfDayStart: true })],
      })
    );
    expect(result.totals).toEqual({ activeSites: 1, upcomingSites: 1, assignedEmployees: 1, absentToday: 2, availableToday: 1 });
    expect(result.projects.map((row) => [row.id, row.upcoming, row.lane])).toEqual([
      ["p1", false, 0],
      ["p2", true, 1],
    ]);
  });

  it("flags late projects and uses the caller's progress weighting", () => {
    const progress = [{ projectId: "p1", count: 2, percentSum: 100, amount: 1000 + 9000, weightedAmount: 1000 * 100 }];
    const late = project({ endDate: "2026-12-01" });
    const without = buildPlanning(input({ projects: [late], workItemProgress: progress }));
    const withFinancials = buildPlanning(input({ projects: [late], workItemProgress: progress, canViewFinancials: true }));
    expect(without.projects[0]).toMatchObject({ progressPercent: 50, isLate: true });
    expect(withFinancials.projects[0]).toMatchObject({ progressPercent: 10, isLate: true });
  });

  it("orders sites by start date then number and labels referenced projects", () => {
    const result = buildPlanning(
      input({
        projects: [project({ _id: "b", number: "PRJ-2", startDate: "2026-12-01" }), project({ _id: "a", number: "PRJ-1", startDate: "2026-12-01" }), project({ _id: "c", number: "PRJ-0", startDate: "2026-12-03" })],
        extraProjectLabels: { held: { number: "PRJ-9", name: "On hold" } },
      })
    );
    expect(result.projects.map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(result.projectLabels.held).toEqual({ number: "PRJ-9", name: "On hold" });
    expect(result.projectLabels.a).toEqual({ number: "PRJ-1", name: "Site" });
  });

  it("never returns money keys", () => {
    const result = buildPlanning(input({ canViewFinancials: true, workItemProgress: [{ projectId: "p1", count: 1, percentSum: 10, amount: 999, weightedAmount: 9990 }] }));
    expect(JSON.stringify(result)).not.toMatch(/amount|price|budget|cost|total"?:\s*\d{3}/i);
  });
});

describe("test-only overrides", () => {
  it("asOf is used only when NODE_ENV=test", () => {
    const now = new Date("2026-12-02T10:00:00.000Z");
    expect(planningToday("2026-01-15", now, "test")).toBe("2026-01-15");
    expect(planningToday("2026-01-15", now, "production")).toBe("2026-12-02");
    expect(planningToday("2026-01-15", now, "development")).toBe("2026-12-02");
    expect(planningToday("not-a-day", now, "test")).toBe("2026-12-02");
  });

  it("today follows the Luxembourg calendar day", () => {
    expect(planningToday(null, new Date("2026-12-02T23:30:00.000Z"), "production")).toBe("2026-12-03");
    expect(planningToday(null, new Date("2026-07-01T21:59:00.000Z"), "production")).toBe("2026-07-01");
    expect(planningToday(null, new Date("2026-07-01T22:00:00.000Z"), "production")).toBe("2026-07-02");
  });

  it("x-no-cache bypasses the cache only when NODE_ENV=test", () => {
    expect(bypassesCache("1", "test")).toBe(true);
    expect(bypassesCache("1", "production")).toBe(false);
    expect(bypassesCache(null, "test")).toBe(false);
  });
});

describe("test report v3 I19: chantier team and chantiers to plan", () => {
  it("shows the team on the chantier's days without planning them", () => {
    const result = buildPlanning(input({ projects: [project({ startDate: "2026-12-02", endDate: "2026-12-03", team: ["u1"] })] }));
    const tom = result.people[0];
    expect(tom.teamByBucket.map((ids) => ids.length)).toEqual([0, 0, 1, 1, 0, 0, 0]);
    expect(tom.teamByBucket[2]).toEqual(["p1"]);
    // Only an assignment plans someone: availability and today's totals are unchanged.
    expect(tom.availabilityByBucket[2]).toBe("available");
    expect(result.totals.assignedEmployees).toBe(0);
  });

  it("drops the team chip on days the person is planned on that chantier", () => {
    const result = buildPlanning(
      input({
        projects: [project({ team: ["u1"] })],
        assignments: [{ _id: "as1", projectId: "p1", userId: "u1", role: "worker", startDate: "2026-12-02", endDate: "2026-12-02" }],
      })
    );
    expect(result.people[0].assignmentsByBucket[2]).toEqual(["p1"]);
    expect(result.people[0].teamByBucket[2]).toEqual([]);
    expect(result.people[0].teamByBucket[3]).toEqual(["p1"]);
  });

  it("offers every chantier to plan, not only the rows of the period", () => {
    const sites = [
      { id: "p1", number: "PRJ-2026-001", name: "Site", startDate: "2026-12-01" },
      { id: "p9", number: "PRJ-2026-009", name: "Later", startDate: "2027-03-01" },
    ];
    expect(buildPlanning(input({ assignableSites: sites })).assignableSites).toEqual(sites);
    expect(buildPlanning(input()).assignableSites).toEqual([{ id: "p1", number: "PRJ-2026-001", name: "Site", startDate: "2026-12-01" }]);
  });
});
