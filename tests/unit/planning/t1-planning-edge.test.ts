/**
 * M05/T1: planning maths edge cases on top of build-planning.test.ts (01-TESTING-STRATEGY §4.1, it.each tables):
 * availabilityOn states table-driven (boundary days, half days, overlapping absences in either order, weekends,
 * leap day, year boundary), buildPlanning over DST weekends / leap day / year boundary, empty inputs, unicode names,
 * pending vs approved on the same day, several sites on one day, 100 % branch table of projectProgress /
 * isProjectLate / checklistProgress, and the 366-day cap (M05-D4) of assignments, absences and planning ranges.
 */
import { describe, expect, it } from "vitest";

import { createAbsenceSchema } from "@/validators/absence.schema";
import { createAssignmentSchema, planningQuerySchema, updateAssignmentSchema } from "@/validators/planning.schema";
import { checklistProgress, missingRequiredItems } from "@/lib/checklists/constants";
import {
  availabilityOn,
  buildPlanning,
  isProjectLate,
  projectProgress,
  type Availability,
  type PlanningAbsenceInput,
  type PlanningInput,
  type WorkItemProgressInput,
} from "@/lib/planning/build-planning";
import { ASSIGNMENT_MAX_DAYS, daySpan, eachDay } from "@/lib/planning/constants";

const absence = (over: Partial<PlanningAbsenceInput> = {}): PlanningAbsenceInput => ({
  _id: "a1",
  userId: "u1",
  type: "holiday",
  status: "approved",
  startDate: "2026-12-07",
  endDate: "2026-12-11",
  halfDayStart: false,
  halfDayEnd: false,
  ...over,
});

function input(over: Partial<PlanningInput> = {}): PlanningInput {
  return {
    from: "2026-12-07",
    to: "2026-12-13",
    granularity: "week",
    today: "2026-12-09",
    canViewFinancials: false,
    projects: [],
    assignments: [],
    absences: [],
    users: [{ _id: "u1", name: "Tom", jobTitle: null }],
    workItemProgress: [],
    ...over,
  };
}

describe("availabilityOn: states table", () => {
  const full = absence();
  const halfStart = absence({ halfDayStart: true });
  const halfEnd = absence({ halfDayEnd: true });
  const halfBoth = absence({ halfDayStart: true, halfDayEnd: true });
  const singleHalfStart = absence({ startDate: "2026-12-09", endDate: "2026-12-09", halfDayStart: true });
  const singleHalfEnd = absence({ startDate: "2026-12-09", endDate: "2026-12-09", halfDayEnd: true });
  const singleFull = absence({ startDate: "2026-12-09", endDate: "2026-12-09" });
  const leap = absence({ startDate: "2028-02-28", endDate: "2028-03-01" });
  const newYear = absence({ startDate: "2026-12-31", endDate: "2027-01-01", halfDayEnd: true });
  const weekend = absence({ startDate: "2026-12-11", endDate: "2026-12-14" }); // Fri → Mon

  it.each<[string, string, PlanningAbsenceInput[], boolean, Availability]>([
    ["no absence, not assigned", "2026-12-09", [], false, "available"],
    ["no absence, assigned", "2026-12-09", [], true, "assigned"],
    ["full absence, first day", "2026-12-07", [full], false, "absent"],
    ["full absence, middle day, assigned anyway", "2026-12-09", [full], true, "absent"],
    ["full absence, last day", "2026-12-11", [full], true, "absent"],
    ["day before the absence", "2026-12-06", [full], true, "assigned"],
    ["day after the absence", "2026-12-12", [full], false, "available"],
    ["half day at the start: start day", "2026-12-07", [halfStart], true, "partial"],
    ["half day at the start: last day stays absent", "2026-12-11", [halfStart], false, "absent"],
    ["half day at the end: first day stays absent", "2026-12-07", [halfEnd], false, "absent"],
    ["half day at the end: end day", "2026-12-11", [halfEnd], false, "partial"],
    ["half days both ends: middle day", "2026-12-09", [halfBoth], false, "absent"],
    ["single-day half (start flag)", "2026-12-09", [singleHalfStart], true, "partial"],
    ["single-day half (end flag)", "2026-12-09", [singleHalfEnd], false, "partial"],
    ["single full day", "2026-12-09", [singleFull], false, "absent"],
    ["half day then full day on the same date → absent", "2026-12-09", [singleHalfStart, singleFull], false, "absent"],
    ["full day then half day on the same date → absent", "2026-12-09", [singleFull, singleHalfStart], false, "absent"],
    ["an unrelated approved absence never matters", "2026-12-20", [full, halfBoth], true, "assigned"],
    ["weekend day inside an absence is absent (calendar days, not working days)", "2026-12-12", [weekend], false, "absent"],
    ["leap day inside an absence", "2028-02-29", [leap], false, "absent"],
    ["leap day is not after the absence's end", "2028-03-01", [leap], true, "absent"],
    ["year boundary: 31 Dec absent", "2026-12-31", [newYear], false, "absent"],
    ["year boundary: 1 Jan half day", "2027-01-01", [newYear], false, "partial"],
    ["year boundary: 2 Jan free", "2027-01-02", [newYear], true, "assigned"],
  ])("%s (%s)", (_label, day, approved, assigned, expected) => {
    expect(availabilityOn(day, approved, assigned)).toBe(expected);
  });
});

describe("buildPlanning edge cases", () => {
  it("an empty company (no users, projects, assignments) has empty rows and zero totals", () => {
    const result = buildPlanning(input({ users: [] }));
    expect(result.buckets).toHaveLength(7);
    expect(result.projects).toEqual([]);
    expect(result.people).toEqual([]);
    expect(result.projectLabels).toEqual({});
    expect(result.totals).toEqual({ activeSites: 0, upcomingSites: 0, assignedEmployees: 0, absentToday: 0, availableToday: 0 });
  });

  it("a reversed range (to < from) yields no bucket instead of throwing", () => {
    const result = buildPlanning(input({ from: "2026-12-13", to: "2026-12-07" }));
    expect(result.buckets).toEqual([]);
    expect(result.people[0].availabilityByBucket).toEqual([]);
    // Today's totals still count the person.
    expect(result.totals.availableToday).toBe(1);
  });

  it.each([
    ["spring DST week (29 Mar 2026)", "2026-03-23", "2026-03-29"],
    ["autumn DST week (25 Oct 2026)", "2026-10-19", "2026-10-25"],
    ["spring DST week (28 Mar 2027)", "2027-03-22", "2027-03-28"],
    ["autumn DST week (31 Oct 2027)", "2027-10-25", "2027-10-31"],
    ["leap-day week (2028-02-29)", "2028-02-28", "2028-03-05"],
    ["year boundary week", "2026-12-28", "2027-01-03"],
  ])("%s: 7 consecutive buckets and an assignment over the Sunday counts every day", (_label, from, to) => {
    const sunday = to;
    const saturday = eachDay(from, to)[5];
    const result = buildPlanning(
      input({
        from,
        to,
        today: from,
        projects: [{ _id: "p1", number: "PRJ-1", name: "Site", status: "in_progress", clientName: null, siteCity: null, supervisor: null, startDate: null, endDate: null }],
        assignments: [{ _id: "s1", projectId: "p1", userId: "u1", role: "worker", startDate: saturday, endDate: sunday }],
      })
    );
    expect(result.buckets.map((bucket) => bucket.start)).toEqual(eachDay(from, to));
    expect(new Set(result.buckets.map((bucket) => bucket.start)).size).toBe(7);
    expect(result.projects[0].assignedCountByBucket).toEqual([0, 0, 0, 0, 0, 1, 1]);
    expect(result.people[0].availabilityByBucket.slice(5)).toEqual(["assigned", "assigned"]);
  });

  it("the leap-day week contains 2028-02-29", () => {
    expect(buildPlanning(input({ from: "2028-02-28", to: "2028-03-05", today: "2028-02-29" })).buckets.map((bucket) => bucket.start)).toContain("2028-02-29");
  });

  it("a person on two sites on the same day is assigned to both (one state, two projects)", () => {
    const site = (id: string, number: string) => ({ _id: id, number, name: id, status: "in_progress" as const, clientName: null, siteCity: null, supervisor: null, startDate: null, endDate: null });
    const result = buildPlanning(
      input({
        projects: [site("p1", "PRJ-1"), site("p2", "PRJ-2")],
        assignments: [
          { _id: "s1", projectId: "p1", userId: "u1", role: "worker", startDate: "2026-12-09", endDate: "2026-12-09" },
          { _id: "s2", projectId: "p2", userId: "u1", role: "supervisor", startDate: "2026-12-09", endDate: "2026-12-10" },
          // Same project twice the same day: counted once.
          { _id: "s3", projectId: "p2", userId: "u1", role: "worker", startDate: "2026-12-10", endDate: "2026-12-10" },
        ],
      })
    );
    const person = result.people[0];
    expect(person.assignmentsByBucket[2].sort()).toEqual(["p1", "p2"]);
    expect(person.assignmentsByBucket[3]).toEqual(["p2"]);
    expect(person.availabilityByBucket.slice(1, 5)).toEqual(["available", "assigned", "assigned", "available"]);
    expect(result.projects.find((row) => row.id === "p2")?.assignedCountByBucket[3]).toBe(1);
    expect(result.totals).toMatchObject({ assignedEmployees: 1, availableToday: 0 });
  });

  it("when a pending and an approved absence cover the same day, the approved one is shown", () => {
    const result = buildPlanning(
      input({
        absences: [
          absence({ _id: "p", status: "pending", type: "training", startDate: "2026-12-08", endDate: "2026-12-10" }),
          absence({ _id: "a", status: "approved", type: "sickness", startDate: "2026-12-09", endDate: "2026-12-09" }),
        ],
      })
    );
    const person = result.people[0];
    expect(person.absenceStatusByBucket.slice(1, 4)).toEqual(["pending", "approved", "pending"]);
    expect(person.absenceTypeByBucket.slice(1, 4)).toEqual(["training", "sickness", "training"]);
    expect(person.availabilityByBucket.slice(1, 4)).toEqual(["available", "absent", "available"]);
    expect(result.totals).toMatchObject({ absentToday: 1, availableToday: 0 });
  });

  it("an absence of another person never changes this person's row", () => {
    const result = buildPlanning(input({ absences: [absence({ userId: "someone-else" })] }));
    expect(result.people[0].availabilityByBucket.every((state) => state === "available")).toBe(true);
  });

  it.each([["Émilie Gaßner-Ørsted"], ["李小龍"], ["Zoë d'Aubigné 🛠️"]])("keeps unicode names and labels untouched: %s", (name) => {
    const result = buildPlanning(
      input({
        users: [{ _id: "u1", name, jobTitle: "Maçon" }],
        projects: [{ _id: "p1", number: "PRJ-É", name, status: "planned", clientName: name, siteCity: "Esch-sur-Alzette", supervisor: { id: "u1", name }, startDate: "2026-12-01", endDate: null }],
      })
    );
    expect(result.people[0]).toMatchObject({ name, jobTitle: "Maçon" });
    expect(result.projects[0]).toMatchObject({ name, clientName: name, supervisor: { id: "u1", name } });
    expect(result.projectLabels.p1).toEqual({ number: "PRJ-É", name });
  });

  it("a site ending on the range start and another starting on the range end are both active (inclusive bounds)", () => {
    const site = (id: string, startDate: string | null, endDate: string | null) => ({ _id: id, number: id, name: id, status: "in_progress" as const, clientName: null, siteCity: null, supervisor: null, startDate, endDate });
    const result = buildPlanning(input({ projects: [site("ends", "2026-11-01", "2026-12-07"), site("starts", "2026-12-13", "2027-01-31"), site("before", "2026-11-01", "2026-12-06")] }));
    expect(result.projects.map((row) => [row.id, row.upcoming])).toEqual([
      ["ends", false],
      ["starts", false],
    ]);
  });
});

describe("projectProgress: every branch", () => {
  const progress = (over: Partial<WorkItemProgressInput>): WorkItemProgressInput => ({ projectId: "p", count: 1, percentSum: 0, amount: 0, weightedAmount: 0, ...over });

  it.each<[string, WorkItemProgressInput | undefined, boolean, number]>([
    ["no work items (undefined)", undefined, true, 0],
    ["count 0", progress({ count: 0, percentSum: 50 }), false, 0],
    ["negative count (corrupt aggregate)", progress({ count: -1, percentSum: 50 }), true, 0],
    ["financials + amount > 0 → weighted", progress({ count: 2, percentSum: 100, amount: 400, weightedAmount: 100 * 100 }), true, 25],
    ["financials + amount 0 → plain average", progress({ count: 2, percentSum: 100 }), true, 50],
    ["financials + negative amount (credit lines) → plain average", progress({ count: 2, percentSum: 100, amount: -10, weightedAmount: -500 }), true, 50],
    ["no financials ignores the amounts", progress({ count: 2, percentSum: 100, amount: 400, weightedAmount: 100 * 100 }), false, 50],
    ["clamps above 100 (weighted)", progress({ count: 1, percentSum: 100, amount: 10, weightedAmount: 2000 }), true, 100],
    ["clamps below 0", progress({ count: 2, percentSum: -40 }), false, 0],
    ["exactly 100", progress({ count: 3, percentSum: 300 }), false, 100],
    ["rounds to two decimals (2/3)", progress({ count: 3, percentSum: 200 }), false, 66.67],
    ["keeps the second decimal (x.x5)", progress({ count: 4, percentSum: 50.2 }), false, 12.55],
    ["decimal percents", progress({ count: 2, percentSum: 0.1 }), false, 0.05],
    ["very large amounts (cents) stay exact", progress({ count: 2, percentSum: 150, amount: 1e13, weightedAmount: 1e13 * 75 }), true, 75],
  ])("%s", (_label, value, canViewFinancials, expected) => {
    expect(projectProgress(value, canViewFinancials)).toBe(expected);
  });

  it.each([
    [99.9, "in_progress", "2026-12-08", true],
    [100, "in_progress", "2026-12-08", false],
    [0, "planned", "2026-12-08", true],
    [0, "on_hold", "2026-12-08", true],
    [0, "draft", "2026-12-08", true],
    [0, "in_progress", "2026-12-09", false],
    [0, "in_progress", "2026-12-10", false],
  ] as const)("isProjectLate(progress %s, %s, end %s, today 2026-12-09) = %s", (progress, status, endDate, expected) => {
    expect(isProjectLate({ status, endDate }, progress, "2026-12-09")).toBe(expected);
  });
});

describe("checklistProgress / missingRequiredItems: every branch", () => {
  const item = (required: boolean, confirmed: boolean, id = `${required}-${confirmed}`) => ({ itemId: id, label: `Étiquette ${id}`, required, confirmed });

  it.each([
    ["empty checklist", [], { confirmed: 0, total: 0, requiredMissing: 0 }],
    ["only optional, unconfirmed", [item(false, false), item(false, false, "b")], { confirmed: 0, total: 2, requiredMissing: 0 }],
    ["only optional, confirmed", [item(false, true)], { confirmed: 1, total: 1, requiredMissing: 0 }],
    ["all required confirmed", [item(true, true), item(true, true, "b")], { confirmed: 2, total: 2, requiredMissing: 0 }],
    ["all required missing", [item(true, false), item(true, false, "b")], { confirmed: 0, total: 2, requiredMissing: 2 }],
    ["mixed", [item(true, true), item(true, false), item(false, true), item(false, false)], { confirmed: 2, total: 4, requiredMissing: 1 }],
  ])("%s", (_label, items, expected) => {
    expect(checklistProgress(items)).toEqual(expected);
    expect(missingRequiredItems(items)).toHaveLength(expected.requiredMissing);
  });

  it("missingRequiredItems keeps the order and the item objects", () => {
    const items = [item(true, false, "z"), item(true, true, "y"), item(true, false, "a")];
    const missing = missingRequiredItems(items);
    expect(missing.map((row) => row.itemId)).toEqual(["z", "a"]);
    expect(missing[0]).toBe(items[0]);
  });
});

describe("366-day cap (M05-D4) and range validators", () => {
  it("a leap year is exactly the cap, a normal year one day under", () => {
    expect(ASSIGNMENT_MAX_DAYS).toBe(366);
    expect(daySpan("2028-01-01", "2028-12-31")).toBe(366);
    expect(daySpan("2026-01-01", "2026-12-31")).toBe(365);
  });

  const assignment = { userId: "64b000000000000000000001", startDate: "2028-01-01" };
  it.each([
    ["2028-12-31", true], // 366 days in a leap year
    ["2029-01-01", false], // 367
    ["2028-01-01", true], // one day
  ])("assignment 2028-01-01 → %s accepted: %s", (endDate, ok) => {
    const result = createAssignmentSchema.safeParse({ ...assignment, endDate });
    expect(result.success).toBe(ok);
    if (!result.success) expect(result.error.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["endDate", "__i18n__:planning.validation.rangeTooLong"]]);
  });

  it("an update moving both dates is capped the same way; an end before the start is refused", () => {
    expect(updateAssignmentSchema.safeParse({ startDate: "2027-01-01", endDate: "2028-01-01" }).success).toBe(true); // 366 days
    expect(updateAssignmentSchema.safeParse({ startDate: "2027-01-01", endDate: "2028-01-02" }).success).toBe(false);
    expect(updateAssignmentSchema.safeParse({ startDate: "2027-01-02", endDate: "2027-01-01" }).success).toBe(false);
  });

  it.each([
    ["2028-12-31", true],
    ["2029-01-01", false],
  ])("absence 2028-01-01 → %s accepted: %s", (endDate, ok) => {
    expect(createAbsenceSchema.safeParse({ type: "holiday", startDate: "2028-01-01", endDate }).success).toBe(ok);
  });

  it.each([
    ["2028-02-29", true],
    ["2027-02-29", false],
    ["2026-13-01", false],
    ["2026-00-10", false],
    ["", false],
  ])("day %s is a valid assignment day: %s", (day, ok) => {
    expect(createAssignmentSchema.safeParse({ ...assignment, startDate: day, endDate: day }).success).toBe(ok);
  });

  it.each([
    ["day", "2028-02-29", "2028-02-29", true],
    ["week", "2028-02-28", "2028-03-05", true],
    ["month", "2028-02-01", "2028-03-13", true], // 42 days
    ["month", "2028-02-01", "2028-03-14", false], // 43 days
    ["week", "2026-10-19", "2026-10-25", true], // over a DST change
  ] as const)("planning %s %s → %s accepted: %s", (granularity, from, to, ok) => {
    expect(planningQuerySchema.safeParse({ from, to, granularity }).success).toBe(ok);
  });
});
