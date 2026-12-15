import { describe, expect, it } from "vitest";

import type { PlanningPersonRow, PlanningProjectRow } from "@/lib/planning/build-planning";
import { agendaDays, barSpan, defaultAssignmentDay, endOfMonthDay, isPlanningMode, planningRange, readPlanningQuery, shiftPlanningAnchor } from "@/lib/planning/view";
import { PLANNING_MAX_DAYS } from "@/lib/planning/constants";
import { daySpan } from "@/lib/planning/constants";

function project(overrides: Partial<PlanningProjectRow>): PlanningProjectRow {
  return {
    id: "p1",
    number: "PRJ-2026-001",
    name: "Site",
    status: "in_progress",
    clientName: null,
    siteCity: null,
    supervisor: null,
    startDate: null,
    endDate: null,
    progressPercent: 0,
    isLate: false,
    upcoming: false,
    assignedCountByBucket: [],
    lane: 0,
    ...overrides,
  };
}

function person(overrides: Partial<PlanningPersonRow>): PlanningPersonRow {
  return { id: "u1", name: "Ana", jobTitle: null, availabilityByBucket: [], absenceTypeByBucket: [], absenceStatusByBucket: [], assignmentsByBucket: [], teamByBucket: [], ...overrides };
}

describe("planningRange", () => {
  it.each([
    ["day", "2026-12-02", "2026-12-02", "2026-12-02"],
    ["week", "2026-12-02", "2026-11-30", "2026-12-06"],
    ["week", "2026-11-30", "2026-11-30", "2026-12-06"],
    ["week", "2026-12-06", "2026-11-30", "2026-12-06"],
    ["week", "2026-10-28", "2026-10-26", "2026-11-01"],
    ["month", "2026-12-17", "2026-12-01", "2026-12-31"],
    ["month", "2026-02-10", "2026-02-01", "2026-02-28"],
    ["month", "2028-02-10", "2028-02-01", "2028-02-29"],
  ] as const)("%s around %s is %s → %s", (granularity, anchor, from, to) => {
    expect(planningRange(granularity, anchor)).toEqual({ from, to });
  });

  it("always stays within the API cap of its granularity", () => {
    for (const granularity of ["day", "week", "month"] as const) {
      for (let month = 1; month <= 12; month += 1) {
        const range = planningRange(granularity, `2026-${String(month).padStart(2, "0")}-15`);
        expect(daySpan(range.from, range.to)).toBeLessThanOrEqual(PLANNING_MAX_DAYS[granularity]);
      }
    }
  });
});

describe("endOfMonthDay", () => {
  it.each([
    ["2026-01-05", "2026-01-31"],
    ["2026-04-30", "2026-04-30"],
    ["2026-12-01", "2026-12-31"],
  ])("%s → %s", (anchor, expected) => expect(endOfMonthDay(anchor)).toBe(expected));
});

describe("shiftPlanningAnchor", () => {
  it.each([
    ["day", "2026-12-31", 1, "2027-01-01"],
    ["day", "2026-03-01", -1, "2026-02-28"],
    ["week", "2026-12-02", 1, "2026-12-09"],
    ["week", "2026-12-02", -1, "2026-11-25"],
    ["month", "2026-01-31", 1, "2026-02-01"],
    ["month", "2026-01-31", -1, "2025-12-01"],
    ["month", "2026-12-15", 1, "2027-01-01"],
  ] as const)("%s %s by %i → %s", (granularity, anchor, direction, expected) => {
    expect(shiftPlanningAnchor(granularity, anchor, direction)).toBe(expected);
  });
});

describe("readPlanningQuery", () => {
  it("keeps valid values", () => {
    expect(readPlanningQuery({ view: "month", date: "2026-05-04", mode: "people" }, "2026-12-02", "week")).toEqual({ granularity: "month", anchor: "2026-05-04", mode: "people" });
  });

  it("falls back to the defaults on unknown values", () => {
    expect(readPlanningQuery({ view: "year", date: "2026-02-30", mode: "gantt" }, "2026-12-02", "day")).toEqual({ granularity: "day", anchor: "2026-12-02", mode: "sites" });
    expect(readPlanningQuery({}, "2026-12-02", "week")).toEqual({ granularity: "week", anchor: "2026-12-02", mode: "sites" });
  });

  it("recognises the two modes only", () => {
    expect(isPlanningMode("sites")).toBe(true);
    expect(isPlanningMode("people")).toBe(true);
    expect(isPlanningMode("Sites")).toBe(false);
    expect(isPlanningMode(null)).toBe(false);
  });
});

describe("defaultAssignmentDay", () => {
  it("proposes today when the range contains it, else the range start", () => {
    expect(defaultAssignmentDay({ from: "2026-11-30", to: "2026-12-06" }, "2026-12-02")).toBe("2026-12-02");
    expect(defaultAssignmentDay({ from: "2027-01-01", to: "2027-01-31" }, "2026-12-02")).toBe("2027-01-01");
    expect(defaultAssignmentDay({ from: "2026-11-01", to: "2026-11-30" }, "2026-12-02")).toBe("2026-11-01");
  });
});

describe("barSpan", () => {
  const days = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];

  it.each([
    [{ startDate: "2026-12-01", endDate: "2026-12-03" }, { start: 1, end: 3 }],
    [{ startDate: "2026-11-01", endDate: "2027-01-31" }, { start: 0, end: 6 }],
    [{ startDate: null, endDate: null }, { start: 0, end: 6 }],
    [{ startDate: "2026-12-06", endDate: null }, { start: 6, end: 6 }],
    [{ startDate: null, endDate: "2026-11-30" }, { start: 0, end: 0 }],
  ])("spans %o as %o", (dates, expected) => {
    expect(barSpan(dates, days)).toEqual(expected);
  });

  it("is null outside the range or without columns", () => {
    expect(barSpan({ startDate: "2026-12-07", endDate: "2026-12-20" }, days)).toBeNull();
    expect(barSpan({ startDate: "2026-11-01", endDate: "2026-11-29" }, days)).toBeNull();
    expect(barSpan({ startDate: "2026-12-04", endDate: "2026-12-02" }, days)).toBeNull();
    expect(barSpan({ startDate: null, endDate: null }, [])).toBeNull();
  });
});

describe("agendaDays", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03"];

  it("lists running sites per day, with the day's planned count", () => {
    const running = project({ id: "a", startDate: "2026-12-02", endDate: "2026-12-10", assignedCountByBucket: [0, 2, 0] });
    const result = agendaDays(days, [running], []);
    expect(result.map((entry) => entry.sites.map((site) => [site.project.id, site.assigned]))).toEqual([[], [["a", 2]], [["a", 0]]]);
  });

  it("shows an upcoming site only on the days someone is planned", () => {
    const upcoming = project({ id: "u", upcoming: true, startDate: "2026-12-02", endDate: "2026-12-03", assignedCountByBucket: [0, 0, 1] });
    expect(agendaDays(days, [upcoming], []).map((entry) => entry.sites.length)).toEqual([0, 0, 1]);
  });

  it("lists approved and pending absences per day, with half days flagged", () => {
    const ana = person({
      id: "ana",
      availabilityByBucket: ["absent", "partial", "available"],
      absenceTypeByBucket: ["holiday", "holiday", "sickness"],
      absenceStatusByBucket: ["approved", "approved", "pending"],
    });
    const bob = person({ id: "bob", availabilityByBucket: ["assigned", "available", "available"], absenceTypeByBucket: [null, null, null], absenceStatusByBucket: [null, null, null] });
    const result = agendaDays(days, [], [ana, bob]);
    expect(result.map((entry) => entry.absent.map((row) => [row.person.id, row.type, row.status, row.partial]))).toEqual([
      [["ana", "holiday", "approved", false]],
      [["ana", "holiday", "approved", true]],
      [["ana", "sickness", "pending", false]],
    ]);
  });
});
