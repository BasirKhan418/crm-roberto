import { describe, expect, it } from "vitest";

import { buildDayCells, formatHoursInput, parseHoursInput, planWeekSave, stepHours, weekDays } from "@/lib/time-entries/week";

describe("M03/F6 time grid helpers", () => {
  it("weekDays returns Monday to Sunday around any day", () => {
    expect(weekDays("2026-12-03")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(weekDays("2026-12-06")[0]).toBe("2026-11-30");
    expect(weekDays("2026-11-30")[6]).toBe("2026-12-06");
  });

  it("buildDayCells: new, single editable, several entries, locked entry, future day", () => {
    const days = weekDays("2026-12-01");
    const cells = buildDayCells(
      days,
      [
        { _id: "a", date: "2026-11-30", hours: 7.5, editable: true, note: "site" },
        { _id: "b", date: "2026-12-01", hours: 2, editable: true },
        { _id: "c", date: "2026-12-01", hours: 1.25, editable: true },
        { _id: "d", date: "2026-12-02", hours: 4, editable: false },
      ],
      "2026-12-02"
    );
    expect(cells[0]).toEqual({ day: "2026-11-30", hours: 7.5, mode: "single", entryId: "a", note: "site" });
    expect(cells[1]).toMatchObject({ hours: 3.25, mode: "locked", entryId: null });
    expect(cells[2]).toMatchObject({ hours: 4, mode: "locked" });
    expect(cells[3]).toMatchObject({ day: "2026-12-03", hours: 0, mode: "new" });
    // Today is 2 Dec: the 3rd (tomorrow) is open, the 4th is too far ahead.
    expect(cells[4]).toMatchObject({ day: "2026-12-04", mode: "locked" });
  });

  it("parseHoursInput accepts dot or comma quarter hours, empty = 0, rejects the rest", () => {
    expect(parseHoursInput("7.5")).toBe(7.5);
    expect(parseHoursInput(" 7,25 ")).toBe(7.25);
    expect(parseHoursInput("")).toBe(0);
    expect(parseHoursInput("24")).toBe(24);
    expect(parseHoursInput("7.3")).toBeNull();
    expect(parseHoursInput("25")).toBeNull();
    expect(parseHoursInput("-1")).toBeNull();
    expect(parseHoursInput("abc")).toBeNull();
  });

  it("stepHours moves by quarters and clamps to 0…24", () => {
    expect(stepHours(7.5, 0.25)).toBe(7.75);
    expect(stepHours(0, -0.25)).toBe(0);
    expect(stepHours(24, 0.25)).toBe(24);
  });

  it("formatHoursInput hides 0 and uses the French comma", () => {
    expect(formatHoursInput(0, "en")).toBe("");
    expect(formatHoursInput(7.5, "en")).toBe("7.5");
    expect(formatHoursInput(7.5, "fr")).toBe("7,5");
  });

  it("planWeekSave creates, updates, deletes and skips unchanged or locked days", () => {
    const cells = [
      { day: "2026-11-30", hours: 0, mode: "new" as const, entryId: null, note: null },
      { day: "2026-12-01", hours: 4, mode: "single" as const, entryId: "x", note: null },
      { day: "2026-12-02", hours: 3, mode: "single" as const, entryId: "y", note: null },
      { day: "2026-12-03", hours: 2, mode: "locked" as const, entryId: null, note: null },
      { day: "2026-12-04", hours: 5, mode: "single" as const, entryId: "z", note: null },
      { day: "2026-12-05", hours: 0, mode: "new" as const, entryId: null, note: null },
    ];
    const operations = planWeekSave(cells, { "2026-11-30": 7.5, "2026-12-01": 6, "2026-12-02": 0, "2026-12-03": 8, "2026-12-04": 5, "2026-12-05": 0 });
    expect(operations).toEqual([
      { kind: "create", day: "2026-11-30", hours: 7.5 },
      { kind: "update", day: "2026-12-01", entryId: "x", hours: 6 },
      { kind: "delete", day: "2026-12-02", entryId: "y" },
    ]);
  });
});
