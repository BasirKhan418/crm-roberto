/**
 * Universal Planning spec (18 Dec 2026): the pure rules behind A03, A04, P01–P07 —
 * conflicts (overlap, half days, working days), recurrence, absence privacy, the board (blocks, conflict marks,
 * repair orders waiting for parts), the planner view (rows per grouping, counters = cells), the 13 sectors.
 */
import { describe, expect, it } from "vitest";

import { absenceVisibleTo, maskAbsences, visibleAbsenceType } from "@/lib/absences/privacy";
import { expandOccurrences } from "@/lib/calendar/recurrence";
import { zonedWallTimeToUtc } from "@/lib/calendar/view";
import { buildBoard, markConflicts, type BoardBlock, type BoardInput } from "@/lib/planning/board";
import { absenceIntervals, assignmentIntervals, conflictsOf, occupiedDays, overlaps, REPAIR_STEPS_NOT_RESERVING, type BusyEntry } from "@/lib/planning/conflicts";
import { formatConflict } from "@/lib/planning/conflict-text";
import { cardsOf, plannerCounters, plannerCountersOfCards, plannerRange, plannerRows, shiftPlannerAnchor, visiblePlannerDays } from "@/lib/planning/planner-view";
import { mergePlanningSettings } from "@/db/repository/planning-settings";
import { PLANNING_GROUPINGS } from "@/lib/planning/resources";
import { PLANNING_SECTOR_KEYS, planningGroupingsFor, planningProfileFor, suggestedDepartments } from "@/lib/planning/sector-config";

const settings = { dayStart: "07:30", dayEnd: "16:00", workingDays: [1, 2, 3, 4, 5] as Array<1 | 2 | 3 | 4 | 5 | 6 | 7> };
const at = (day: string, time: string) => zonedWallTimeToUtc(day, time);

describe("conflicts (P05)", () => {
  it("two jobs the same day at different hours do not overlap; overlapping hours do", () => {
    const morning = { start: at("2026-12-21", "08:00"), end: at("2026-12-21", "12:00") };
    const afternoon = { start: at("2026-12-21", "13:00"), end: at("2026-12-21", "16:00") };
    const lunch = { start: at("2026-12-21", "11:00"), end: at("2026-12-21", "14:00") };
    expect(overlaps(morning, afternoon)).toBe(false);
    expect(overlaps(morning, lunch)).toBe(true);
    // Touching ends are not an overlap (12:00 → 12:00).
    expect(overlaps(morning, { start: at("2026-12-21", "12:00"), end: at("2026-12-21", "13:00") })).toBe(false);
  });

  it("an assignment without hours takes the company working day, on working days only (first and last day kept)", () => {
    // Fri 18 → Tue 22 Dec 2026: Fri, Mon, Tue (the weekend is skipped).
    expect(occupiedDays("2026-12-18", "2026-12-22", settings.workingDays)).toEqual(["2026-12-18", "2026-12-21", "2026-12-22"]);
    const [first] = assignmentIntervals({ startDay: "2026-12-21", endDay: "2026-12-21" }, settings);
    expect(first.start.toISOString()).toBe(at("2026-12-21", "07:30").toISOString());
    expect(first.end.toISOString()).toBe(at("2026-12-21", "16:00").toISOString());
    const [timed] = assignmentIntervals({ startDay: "2026-12-21", endDay: "2026-12-21", startTime: "13:00", endTime: "15:00" }, settings);
    expect(timed.start.toISOString()).toBe(at("2026-12-21", "13:00").toISOString());
  });

  it("half days split the working day at its middle (A03)", () => {
    const [afternoon] = absenceIntervals({ startDay: "2026-12-21", endDay: "2026-12-21", halfDayStart: true }, settings);
    expect(afternoon.half).toBe("afternoon");
    // 07:30–16:00 → middle 11:45.
    expect(afternoon.start.toISOString()).toBe(at("2026-12-21", "11:45").toISOString());
    const span = absenceIntervals({ startDay: "2026-12-21", endDay: "2026-12-23", halfDayEnd: true }, settings);
    expect(span.map((row) => row.half)).toEqual([null, null, "morning"]);
    expect(span[2].end.toISOString()).toBe(at("2026-12-23", "11:45").toISOString());
    // A morning job does not collide with an afternoon off; an afternoon job does.
    expect(overlaps({ start: at("2026-12-21", "08:00"), end: at("2026-12-21", "11:00") }, afternoon)).toBe(false);
    expect(overlaps({ start: at("2026-12-21", "13:00"), end: at("2026-12-21", "15:00") }, afternoon)).toBe(true);
  });

  it("conflictsOf only reports the people / resources / vehicle being booked, once per record", () => {
    const entry = (patch: Partial<BusyEntry>): BusyEntry => ({
      start: at("2026-12-21", "08:00"),
      end: at("2026-12-21", "12:00"),
      resourceType: "person",
      resourceId: "u1",
      source: "assignment",
      sourceId: "a1",
      label: "Site A",
      ...patch,
    });
    const busy = [entry({}), entry({}), entry({ resourceId: "u2" }), entry({ resourceType: "resource", resourceId: "r1", sourceId: "b1", source: "booking" }), entry({ resourceType: "vehicle", resourceId: "v1", sourceId: "e1", source: "booking" })];
    const candidate = { intervals: [{ start: at("2026-12-21", "10:00"), end: at("2026-12-21", "11:00") }], userIds: ["u1"], resourceIds: ["r1"], vehicleId: "v1" };
    expect(conflictsOf(candidate, busy).map((row) => `${row.resourceType}:${row.resourceId}`)).toEqual(["person:u1", "resource:r1", "vehicle:v1"]);
    expect(conflictsOf({ ...candidate, intervals: [{ start: at("2026-12-21", "13:00"), end: at("2026-12-21", "15:00") }] }, busy)).toEqual([]);
  });

  it("a repair order waiting for parts or insurance (or done) no longer holds its bay (spec §5.2)", () => {
    expect(REPAIR_STEPS_NOT_RESERVING).toEqual(expect.arrayContaining(["waiting_parts", "awaiting_insurance"]));
  });
});

describe("recurrence (§3)", () => {
  it("expands a weekly 09:00 meeting at the same wall time across the DST change", () => {
    const start = at("2026-03-16", "09:00");
    const occurrences = expandOccurrences({ start, end: new Date(start.getTime() + 3600_000), allDay: false, recurrence: { frequency: "weekly", interval: 1 } }, start, at("2026-04-07", "00:00"));
    expect(occurrences.map((row) => row.day)).toEqual(["2026-03-16", "2026-03-23", "2026-03-30", "2026-04-06"]);
    expect(occurrences.map((row) => row.start.toISOString())).toEqual(occurrences.map((row) => at(row.day, "09:00").toISOString()));
  });

  it("stops at « until » (inclusive) and skips the 31st of shorter months", () => {
    const start = at("2026-01-31", "10:00");
    const occurrences = expandOccurrences({ start, end: start, allDay: false, recurrence: { frequency: "monthly", interval: 1, until: "2026-05-31" } }, start, at("2026-12-31", "00:00"));
    expect(occurrences.map((row) => row.day)).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]);
  });

  it("a non-repeating event is its own single occurrence, only inside the window", () => {
    const start = at("2026-12-21", "09:00");
    expect(expandOccurrences({ start, end: at("2026-12-21", "10:00"), allDay: false, recurrence: null }, at("2026-12-21", "00:00"), at("2026-12-22", "00:00"))).toHaveLength(1);
    expect(expandOccurrences({ start, end: at("2026-12-21", "10:00"), allDay: false, recurrence: null }, at("2026-12-22", "00:00"), at("2026-12-23", "00:00"))).toHaveLength(0);
  });
});

describe("absence privacy (A04)", () => {
  const colleague = { userId: "u2", canSeeTeamAbsences: false };
  const manager = { userId: "m1", canSeeTeamAbsences: true };
  it("only the person and the reviewers see the type; everyone else sees « unavailable »", () => {
    expect(visibleAbsenceType(colleague, { userId: "u1", type: "sickness" })).toBeNull();
    expect(visibleAbsenceType({ userId: "u1", canSeeTeamAbsences: false }, { userId: "u1", type: "sickness" })).toBe("sickness");
    expect(visibleAbsenceType(manager, { userId: "u1", type: "sickness" })).toBe("sickness");
  });

  it("pending requests are shown to the person and the reviewers only", () => {
    expect(absenceVisibleTo(colleague, { userId: "u1", status: "pending" })).toBe(false);
    expect(absenceVisibleTo(colleague, { userId: "u1", status: "approved" })).toBe(true);
    expect(absenceVisibleTo(manager, { userId: "u1", status: "pending" })).toBe(true);
    expect(absenceVisibleTo(manager, { userId: "u1", status: "cancelled" })).toBe(false);
  });

  it("maskAbsences replaces the type in GET /api/planning for colleagues and hides their pending requests", () => {
    const result = {
      people: [
        { id: "u1", absenceStatusByBucket: ["approved", "pending", null], absenceTypeByBucket: ["sickness", "holiday", null] },
        { id: "u2", absenceStatusByBucket: ["approved"], absenceTypeByBucket: ["holiday"] },
      ],
    } as unknown as Parameters<typeof maskAbsences>[0];
    const masked = maskAbsences(result, colleague);
    expect(masked.people[0].absenceTypeByBucket).toEqual(["unavailable", null, null]);
    expect(masked.people[0].absenceStatusByBucket).toEqual(["approved", null, null]);
    // The viewer's own row is untouched; a reviewer gets everything.
    expect(masked.people[1].absenceTypeByBucket).toEqual(["holiday"]);
    expect(maskAbsences(result, manager)).toBe(result);
  });
});

function input(patch: Partial<BoardInput> = {}): BoardInput {
  return {
    from: "2026-12-21",
    to: "2026-12-25",
    settings,
    viewer: { userId: "viewer", canSeeTeamAbsences: false },
    people: [
      { id: "u1", name: "Anna", jobTitle: null, departmentKey: null, teamIds: ["t1"] },
      { id: "u2", name: "Ben", jobTitle: null, departmentKey: null, teamIds: [] },
    ],
    resources: [{ id: "r1", name: "Lift 1", kind: "lift", reference: null, departmentKey: "mechanics" }],
    teams: [{ id: "t1", name: "Team A", color: null, memberIds: ["u1"], departmentKey: null }],
    projects: [{ id: "p1", number: "P-1", name: "Villa Kirchberg", clientName: "Client X", siteCity: null, status: "in_progress", workflowStep: null, startDate: null, endDate: null, color: "blue" }],
    vehicles: [{ id: "v1", label: "VW Golf", plate: "AB-123", clientName: "Client Y" }],
    assignments: [],
    bookings: [],
    repairOrders: [],
    absences: [],
    internal: [],
    ...patch,
  };
}

const assignment = (patch: Partial<BoardInput["assignments"][number]> = {}): BoardInput["assignments"][number] => ({
  id: "a1",
  projectId: "p1",
  userId: "u1",
  startDay: "2026-12-21",
  endDay: "2026-12-21",
  startTime: null,
  endTime: null,
  intervention: "Tiling",
  teamId: null,
  batchId: null,
  ...patch,
});

describe("board (P01–P05)", () => {
  it("an assignment becomes one block per working day with the project name, hours and task (spec §4.1 cards)", () => {
    const board = buildBoard(input({ assignments: [assignment({ endDay: "2026-12-23" })] }));
    const blocks = board.blocks.filter((block) => block.kind === "assignment");
    expect(blocks.map((block) => block.day)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(blocks[0]).toMatchObject({ title: "Villa Kirchberg", task: "Tiling", start: "07:30", end: "16:00", spanStart: "2026-12-21", spanEnd: "2026-12-23", conflict: false });
  });

  it("marks existing overlaps as conflicts, not two jobs at different hours of the same day", () => {
    const sameDay = buildBoard(input({ assignments: [assignment({ startTime: "08:00", endTime: "12:00" }), assignment({ id: "a2", startTime: "13:00", endTime: "16:00" })] }));
    expect(sameDay.blocks.some((block) => block.conflict)).toBe(false);
    const overlapping = buildBoard(input({ assignments: [assignment({ startTime: "08:00", endTime: "12:00" }), assignment({ id: "a2", startTime: "11:00", endTime: "16:00" })] }));
    expect(overlapping.blocks.filter((block) => block.conflict)).toHaveLength(2);
  });

  it("an approved absence is « unavailable » for colleagues and blocks the person (A03); pending ones are hidden", () => {
    const board = buildBoard(
      input({
        absences: [
          { id: "x1", userId: "u1", type: "sickness", status: "approved", startDay: "2026-12-21", endDay: "2026-12-21", halfDayStart: false, halfDayEnd: false },
          { id: "x2", userId: "u2", type: "holiday", status: "pending", startDay: "2026-12-21", endDay: "2026-12-21", halfDayStart: false, halfDayEnd: false },
        ],
        assignments: [assignment()],
      })
    );
    const absences = board.blocks.filter((block) => block.kind === "absence");
    expect(absences).toHaveLength(1);
    expect(absences[0].absenceType).toBeNull();
    // Existing data planned over the approved absence is flagged.
    expect(board.blocks.find((block) => block.kind === "assignment")?.conflict).toBe(true);
  });

  it("a repair order waiting for parts frees its lift; one booked by an appointment is shown once", () => {
    const order = { projectId: "p1", resourceId: "r1", arrivalAt: at("2026-12-21", "08:00"), end: at("2026-12-21", "12:00"), vehicleId: "v1", workflowStep: "in_repair", title: "RO-1", task: "Brakes" };
    expect(buildBoard(input({ repairOrders: [order] })).blocks.filter((block) => block.kind === "repair_order")).toHaveLength(1);
    expect(buildBoard(input({ repairOrders: [{ ...order, workflowStep: "waiting_parts" }] })).blocks).toHaveLength(0);
    const booking = {
      id: "e1",
      title: "Revision",
      type: "appointment",
      start: at("2026-12-21", "08:00"),
      end: at("2026-12-21", "10:00"),
      allDay: false,
      attendeeIds: ["u2"],
      resourceIds: ["r1"],
      vehicleId: "v1",
      projectId: "p1",
      clientName: null,
      intervention: "Revision",
      departmentKey: null,
      batchId: null,
    };
    const board = buildBoard(input({ repairOrders: [order], bookings: [booking] }));
    expect(board.blocks.map((block) => block.kind)).toEqual(["booking"]);
    // Garage card: the vehicle first, then the operation (spec §5.1 « VW Golf – Revision »).
    expect(board.blocks[0]).toMatchObject({ title: "VW Golf", task: "Revision", departmentKey: "mechanics" });
  });

  it("markConflicts ignores two unavailabilities of the same person", () => {
    const base: BoardBlock = { id: "1", kind: "absence", recordId: "x", batchId: null, day: "2026-12-21", start: "00:00", end: "24:00", allDay: true, userIds: ["u1"], teamId: null, resourceIds: [], vehicleId: null, projectId: null, clientName: null, title: "", task: "", departmentKey: null, status: null, conflict: false };
    expect(markConflicts([base, { ...base, id: "2", kind: "internal", recordId: "y" }]).some((block) => block.conflict)).toBe(false);
  });
});

describe("planner view (P02, P05 counters, P06)", () => {
  const board = buildBoard(
    input({
      assignments: [assignment({ batchId: "b1", teamId: "t1" }), assignment({ id: "a2", userId: "u2", batchId: "b1", teamId: "t1" })],
      bookings: [
        {
          id: "e1",
          title: "Reservation",
          type: "reservation",
          start: at("2026-12-21", "07:30"),
          end: at("2026-12-21", "16:00"),
          allDay: false,
          attendeeIds: [],
          resourceIds: ["r1"],
          vehicleId: null,
          projectId: "p1",
          clientName: null,
          intervention: null,
          departmentKey: null,
          batchId: "b1",
        },
      ],
    })
  );

  it("a multi-resource booking is visible under every grouping (person, team, project, resource, client)", () => {
    const context = { board, departments: [], labels: { noTeam: "" } };
    expect(plannerRows("person", context, board.blocks).map((row) => row.id)).toEqual(["u1", "u2"]);
    expect(plannerRows("resource", context, board.blocks).map((row) => row.id)).toEqual(["r1"]);
    expect(plannerRows("project", context, board.blocks).map((row) => row.id)).toContain("p1");
    expect(plannerRows("client", context, board.blocks).map((row) => row.id)).toEqual(["Client X"]);
    expect(plannerRows("team", context, board.blocks).map((row) => row.id)).toContain("t1");
  });

  it("rows carry the spec §4 / §5 details: team of a person, supervisor · dates · progress, team workload, operator", () => {
    const detailed = buildBoard(
      input({
        assignments: [assignment()],
        people: [
          { id: "u1", name: "Marco", jobTitle: "Mason", departmentKey: null, teamIds: ["t1"] },
          { id: "u2", name: "Sofia", jobTitle: null, departmentKey: null, teamIds: [] },
        ],
        projects: [{ id: "p1", number: "P-1", name: "Villa Bissen", clientName: "Client X", siteCity: null, status: "in_progress", workflowStep: null, supervisorId: "u2", startDate: "2026-12-14", endDate: "2027-01-29", progress: 42, color: "blue" }],
        resources: [{ id: "r1", name: "Van 1", kind: "vehicle", reference: "LX-1", departmentKey: null, assignedUserIds: ["u1"] }],
      })
    );
    const context = {
      board: detailed,
      departments: [],
      labels: { noTeam: "", members: (count: number) => `${count} members`, workload: (minutes: number) => `${minutes / 60} h`, dates: (start: string | null, end: string | null) => `${start} – ${end}` },
    };
    const [marco] = plannerRows("person", context, detailed.blocks);
    expect(marco.subtitle).toBe("Mason · Team A");
    const [project] = plannerRows("project", context, detailed.blocks);
    expect(project).toMatchObject({ subtitle: "P-1 · Client X", meta: "Sofia · 2026-12-14 – 2027-01-29", progress: 42 });
    // Untimed assignment = the working day 07:30–16:00 = 8.5 h for Marco, the team's only member.
    const [team] = plannerRows("team", context, detailed.blocks);
    expect(team).toMatchObject({ subtitle: "1 members · 8.5 h", meta: "Marco" });
    const [van] = plannerRows("resource", context, detailed.blocks);
    expect(van).toMatchObject({ subtitle: "LX-1", meta: "Marco" });
  });

  it("counters are computed from the very blocks the grid shows (Olavo 18 Dec: never « 0 assigned » next to a visible entry)", () => {
    const counters = plannerCounters(board.blocks, board.people.length);
    expect(counters.work).toBe(board.blocks.filter((block) => block.kind !== "absence" && block.kind !== "internal").length);
    expect(counters.projects).toBe(1);
    expect(counters.conflicts).toBe(0);
    expect(plannerCounters([], 2).work).toBe(0);
  });

  it("groups the people of one booking into one card per row, except in the person view", () => {
    const sameRow = board.blocks.filter((block) => block.kind === "assignment");
    expect(cardsOf(sameRow, "project")).toHaveLength(1);
    expect(cardsOf(sameRow, "project")[0].userIds).toEqual(["u1", "u2"]);
    expect(cardsOf(sameRow, "person")).toHaveLength(2);
  });

  it("the counters read the cards on screen: the same number of assignments whatever the grouping", () => {
    const work = board.blocks.filter((block) => block.kind === "assignment");
    const perPerson = plannerCountersOfCards(cardsOf(work, "person"), board.people.length);
    const perProject = plannerCountersOfCards(cardsOf(work, "project"), board.people.length);
    expect(perPerson.work).toBe(2);
    expect(perProject.work).toBe(perPerson.work);
    // An equipment card without people still counts one booking.
    const equipment = board.blocks.filter((block) => block.kind === "booking");
    expect(plannerCountersOfCards(cardsOf(equipment, "resource"), 0).work).toBe(equipment.length ? 1 : 0);
  });

  it("periods: week Mon–Fri without the weekend unless asked, month and Gantt over the month, navigation by period", () => {
    expect(plannerRange("week", "2026-12-23")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(plannerRange("month", "2026-12-23")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(visiblePlannerDays({ from: "2026-12-21", to: "2026-12-27" }, { showWeekend: false, workingDays: settings.workingDays, blocks: [] })).toHaveLength(5);
    expect(visiblePlannerDays({ from: "2026-12-21", to: "2026-12-27" }, { showWeekend: true, workingDays: settings.workingDays, blocks: [] })).toHaveLength(7);
    expect(shiftPlannerAnchor("week", "2026-12-23", 1)).toBe("2026-12-30");
    expect(shiftPlannerAnchor("day", "2026-12-23", -1)).toBe("2026-12-22");
  });
});

describe("13 sectors (P07)", () => {
  it("every sector of the spec has a planning profile; person rows always, data-less rows hidden (scope guard)", () => {
    expect(PLANNING_SECTOR_KEYS.sort()).toEqual(
      ["architecture", "carpenter", "cleaning", "construction", "electrician", "gardener", "garage", "graphic_design", "it_services", "painter", "plumber", "professional_services", "retail"].sort()
    );
    for (const key of PLANNING_SECTOR_KEYS) {
      const config = planningProfileFor(key);
      const groupings = planningGroupingsFor(config, { teams: 0, resources: 0, departments: 0, vehicles: false, clients: false });
      // Person rows always; the rows that need no data (project) whenever the sector plans projects. The garage
      // (approved mockups) and retail plan people, teams, departments and equipment instead.
      expect(groupings, key).toContain("person");
      expect(groupings, key).toEqual(config.groupings.filter((grouping) => grouping === "person" || grouping === "project"));
      for (const grouping of config.groupings) expect(PLANNING_GROUPINGS).toContain(grouping);
    }
  });

  it("the garage gets the workshop: hourly day by default, vehicle / equipment / department rows when it has them", () => {
    const garage = planningProfileFor("garage");
    expect(garage.profile).toBe("workshop");
    expect(planningGroupingsFor(garage, { teams: 1, resources: 2, departments: 3, vehicles: true, clients: true })).toEqual(expect.arrayContaining(["vehicle", "resource", "department", "team"]));
    expect(suggestedDepartments(garage, "fr").length).toBeGreaterThan(0);
  });

  it("an unknown sector falls back to services (or field service with the construction licence)", () => {
    expect(planningProfileFor("unknown").profile).toBe("services");
    expect(planningProfileFor(null, { construction: true }).profile).toBe("field_service");
  });
});

describe("conflict wording (P05: name the resource and the period)", () => {
  const conflict = (start: Date, end: Date) => ({
    resourceType: "person" as const,
    resourceId: "u1",
    resourceName: "Lucas",
    source: "absence" as const,
    sourceId: "x",
    label: "Indisponible",
    start: start.toISOString(),
    end: end.toISOString(),
  });

  it("hours on one day, a half day ending at midnight as 24:00, a whole day as « toute la journée »", () => {
    expect(formatConflict(conflict(at("2026-12-17", "07:30"), at("2026-12-17", "16:00")), "fr")).toBe("Lucas — Indisponible (jeu. 17 déc., 07:30–16:00)");
    expect(formatConflict(conflict(at("2026-12-18", "11:45"), at("2026-12-19", "00:00")), "fr")).toBe("Lucas — Indisponible (ven. 18 déc., 11:45–24:00)");
    expect(formatConflict(conflict(at("2026-12-18", "00:00"), at("2026-12-19", "00:00")), "en")).toBe("Lucas — Indisponible (Fri 18 Dec, all day)");
    expect(formatConflict(conflict(at("2026-12-17", "00:00"), at("2026-12-19", "00:00")), "fr")).toBe("Lucas — Indisponible (jeu. 17 déc. → ven. 18 déc., toute la journée)");
  });
});

describe("working time per sector", () => {
  it("the garage opens 08:00–17:00 by default, field service 07:30–16:00; saved hours always win", () => {
    const garage = mergePlanningSettings(null, planningProfileFor("garage"), "fr");
    expect([garage.dayStart, garage.dayEnd]).toEqual(["08:00", "17:00"]);
    const site = mergePlanningSettings(null, planningProfileFor("construction"), "fr");
    expect([site.dayStart, site.dayEnd]).toEqual(["07:30", "16:00"]);
    const saved = mergePlanningSettings({ dayStart: "06:00", dayEnd: "14:00" }, planningProfileFor("garage"), "fr");
    expect([saved.dayStart, saved.dayEnd]).toEqual(["06:00", "14:00"]);
  });
});
