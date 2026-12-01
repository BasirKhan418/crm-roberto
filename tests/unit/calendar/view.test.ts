/** M03/F4: calendar view helpers (Luxembourg days, visible ranges, item placement). */
import { describe, expect, it } from "vitest";

import {
  addDays,
  businessToday,
  fetchRange,
  gridPosition,
  isCalendarView,
  isDayString,
  itemDays,
  itemsByDay,
  shiftAnchor,
  startOfWeekDay,
  visibleDays,
  weekdayIndex,
  zonedDay,
  zonedTime,
  zonedWallTimeToUtc,
} from "@/lib/calendar/view";

describe("days", () => {
  it("validates day strings and views", () => {
    expect(isDayString("2026-12-07")).toBe(true);
    expect(isDayString("2026-02-30")).toBe(false);
    expect(isDayString("7/12/2026")).toBe(false);
    expect(isCalendarView("agenda")).toBe(true);
    expect(isCalendarView("year")).toBe(false);
  });

  it("weeks start on Monday", () => {
    expect(weekdayIndex("2026-12-07")).toBe(0); // Monday
    expect(weekdayIndex("2026-12-13")).toBe(6); // Sunday
    expect(startOfWeekDay("2026-12-13")).toBe("2026-12-07");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("Luxembourg day and time of an instant, winter and summer", () => {
    expect(zonedDay(new Date("2026-12-01T23:30:00.000Z"))).toBe("2026-12-02");
    expect(zonedTime(new Date("2026-12-01T08:00:00.000Z"))).toBe("09:00");
    expect(zonedTime(new Date("2026-07-01T08:00:00.000Z"))).toBe("10:00");
    expect(businessToday(new Date("2026-12-31T23:10:00.000Z"))).toBe("2027-01-01");
  });

  it("wall time → UTC is DST-safe", () => {
    expect(zonedWallTimeToUtc("2026-12-08", "09:00").toISOString()).toBe("2026-12-08T08:00:00.000Z");
    expect(zonedWallTimeToUtc("2026-07-08", "09:00").toISOString()).toBe("2026-07-08T07:00:00.000Z");
    expect(zonedWallTimeToUtc("2026-03-29", "12:00").toISOString()).toBe("2026-03-29T10:00:00.000Z");
  });
});

describe("visible days and ranges", () => {
  it("month = 42 days from the Monday before the 1st; week = Mon–Sun; day = 1; agenda = 30", () => {
    const month = visibleDays("month", "2026-12-15");
    expect(month).toHaveLength(42);
    expect(month[0]).toBe("2026-11-30");
    expect(month[41]).toBe("2027-01-10");
    expect(visibleDays("week", "2026-12-10")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(visibleDays("day", "2026-12-10")).toEqual(["2026-12-10"]);
    expect(visibleDays("agenda", "2026-12-10")).toHaveLength(30);
  });

  it("fetch range pads one day each side and stays within 92 days", () => {
    expect(fetchRange("month", "2026-12-15")).toEqual({ from: "2026-11-29T00:00:00.000Z", to: "2027-01-12T00:00:00.000Z" });
    const { from, to } = fetchRange("agenda", "2026-12-15");
    expect((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000).toBeLessThanOrEqual(92);
  });

  it("shifts by month, week, day and agenda length", () => {
    expect(shiftAnchor("month", "2026-01-31", 1)).toBe("2026-02-01");
    expect(shiftAnchor("month", "2026-01-15", -1)).toBe("2025-12-01");
    expect(shiftAnchor("week", "2026-12-10", 1)).toBe("2026-12-17");
    expect(shiftAnchor("day", "2026-12-10", -1)).toBe("2026-12-09");
    expect(shiftAnchor("agenda", "2026-12-10", 1)).toBe("2027-01-09");
  });
});

describe("items", () => {
  const allDay = { id: "a", start: "2026-12-07T00:00:00.000Z", end: "2026-12-09T00:00:00.000Z", allDay: true };
  const lateEvening = { id: "b", start: "2026-12-07T22:30:00.000Z", end: "2026-12-07T23:00:00.000Z", allDay: false };
  const meeting = { id: "c", start: "2026-12-07T08:00:00.000Z", end: "2026-12-07T09:30:00.000Z", allDay: false };

  it("all-day items cover start…end inclusive (UTC dates); timed items take their Luxembourg day", () => {
    expect(itemDays(allDay)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(itemDays(lateEvening)).toEqual(["2026-12-07"]);
    expect(itemDays({ ...lateEvening, start: "2026-12-07T23:30:00.000Z", end: "2026-12-08T00:30:00.000Z" })).toEqual(["2026-12-08"]);
    expect(itemDays({ ...allDay, end: "2026-12-01T00:00:00.000Z" })).toEqual(["2026-12-07"]);
    expect(itemDays({ ...allDay, start: "garbage" })).toEqual([]);
  });

  it("groups items per visible day and ignores days outside", () => {
    const map = itemsByDay([allDay, meeting], ["2026-12-08", "2026-12-07"]);
    expect(map.get("2026-12-07")?.map((item) => item.id)).toEqual(["a", "c"]);
    expect(map.get("2026-12-08")?.map((item) => item.id)).toEqual(["a"]);
    expect(map.has("2026-12-09")).toBe(false);
  });

  it("grid position in hours from 07:00 Luxembourg; outside the grid is pinned; all-day has none", () => {
    expect(gridPosition(meeting, "2026-12-07")).toEqual({ top: 2, height: 1.5 });
    expect(gridPosition(lateEvening, "2026-12-07")).toEqual({ top: 12.5, height: 0.5 });
    expect(gridPosition({ ...meeting, start: "2026-12-07T04:00:00.000Z", end: "2026-12-07T05:00:00.000Z" }, "2026-12-07")).toEqual({ top: 0, height: 0.5 });
    expect(gridPosition({ ...meeting, end: meeting.start }, "2026-12-07")).toEqual({ top: 2, height: 0.5 });
    expect(gridPosition(allDay, "2026-12-07")).toBeNull();
  });
});
