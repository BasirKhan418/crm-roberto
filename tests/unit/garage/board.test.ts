import { describe, expect, it } from "vitest";

import { zonedWallTimeToUtc } from "@/lib/calendar/view";
import { boardDays, boardLanes, businessDayStart, dayParam, itemsOnDay, laneOf, parseDayParam, spansDays, UNASSIGNED_LANE, weekStart } from "@/lib/garage/board";

/** An instant given in Luxembourg wall time (the board's days are Luxembourg days). */
const pad = (value: number) => String(value).padStart(2, "0");
const iso = (y: number, m: number, d: number, h = 0, min = 0) => zonedWallTimeToUtc(`${y}-${pad(m)}-${pad(d)}`, `${pad(h)}:${pad(min)}`).toISOString();

describe("workshop board helpers", () => {
  it("weeks start on Monday and days are consecutive local days", () => {
    expect(dayParam(weekStart(new Date(2026, 11, 17)))).toBe("2026-12-14"); // Thursday → Monday
    expect(dayParam(weekStart(new Date(2026, 11, 20)))).toBe("2026-12-14"); // Sunday → Monday
    expect(dayParam(weekStart(new Date(2026, 11, 14)))).toBe("2026-12-14");
    const days = boardDays(new Date(2026, 2, 23)); // week with the spring DST change
    expect(days.map(dayParam)).toEqual(["2026-03-23", "2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29"]);
  });

  it("places items on every day they overlap", () => {
    const order = { start: iso(2026, 12, 14, 8), end: iso(2026, 12, 16, 17) };
    const appointment = { start: iso(2026, 12, 15, 9), end: iso(2026, 12, 15, 10) };
    const instant = { start: iso(2026, 12, 17, 9), end: iso(2026, 12, 17, 9) };
    const endsAtMidnight = { start: iso(2026, 12, 17, 9), end: iso(2026, 12, 18) };
    const items = [order, appointment, instant, endsAtMidnight];
    const days = boardDays(new Date(2026, 11, 14));
    expect(days.map((day) => itemsOnDay(items, day).length)).toEqual([1, 2, 1, 2, 0, 0, 0]);
    expect(spansDays(order)).toBe(true);
    expect(spansDays(appointment)).toBe(false);
    expect(spansDays(endsAtMidnight)).toBe(false);
  });

  it("uses Luxembourg days whatever the viewer's time zone", () => {
    expect(businessDayStart(new Date(2026, 11, 17)).toISOString()).toBe("2026-12-16T23:00:00.000Z");
    // 23:30 in Luxembourg is still the same Luxembourg day.
    const late = { start: iso(2026, 12, 17, 23, 30), end: iso(2026, 12, 17, 23, 45) };
    expect(itemsOnDay([late], new Date(2026, 11, 17))).toHaveLength(1);
    expect(itemsOnDay([late], new Date(2026, 11, 18))).toHaveLength(0);
  });

  it("adds the unassigned lane only when needed", () => {
    const resources = [{ _id: "a", name: "Pont 1" }, { _id: "b", name: "Pont 2" }];
    expect(boardLanes(resources, [{ resourceId: "a" }]).map((lane) => lane.key)).toEqual(["a", "b"]);
    expect(boardLanes(resources, [{ resourceId: null }]).map((lane) => lane.key)).toEqual(["a", "b", UNASSIGNED_LANE]);
    expect(laneOf({ resourceId: null })).toBe(UNASSIGNED_LANE);
  });

  it("parses only real yyyy-mm-dd days", () => {
    expect(dayParam(parseDayParam("2026-12-14")!)).toBe("2026-12-14");
    expect(parseDayParam("2026-02-30")).toBeNull();
    expect(parseDayParam("14/12/2026")).toBeNull();
    expect(parseDayParam(null)).toBeNull();
  });
});
