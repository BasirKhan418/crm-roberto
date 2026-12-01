/**
 * M03/T7: zonedParts caches the zone offset per UTC hour (lib/tasks/dates.ts). It must equal Intl.formatToParts for
 * every instant, including the hours that contain a DST transition and zones with 30/45-minute offsets or shifts.
 */
import { describe, expect, it } from "vitest";

import { dayBounds, zonedMidnight, zonedParts } from "@/lib/tasks/dates";

function reference(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

const ZONES = ["Europe/Luxembourg", "UTC", "America/St_Johns", "Asia/Kathmandu", "Australia/Lord_Howe", "America/New_York", "Pacific/Chatham"];

describe("zonedParts", () => {
  it.each(ZONES)("equals Intl every 7 minutes 13 seconds across 2026 in %s (DST transitions included)", (timeZone) => {
    const start = Date.UTC(2026, 0, 1);
    const end = Date.UTC(2027, 0, 1);
    let checked = 0;
    for (let time = start; time < end; time += 433_000) {
      const date = new Date(time);
      expect(zonedParts(date, timeZone), `${timeZone} ${date.toISOString()}`).toEqual(reference(date, timeZone));
      checked += 1;
    }
    expect(checked).toBeGreaterThan(70_000);
  });

  it.each([
    // Luxembourg: 29 March 2026 01:00 UTC → CEST, 25 October 2026 01:00 UTC → CET.
    ["Europe/Luxembourg", "2026-03-29T00:59:59.999Z"],
    ["Europe/Luxembourg", "2026-03-29T01:00:00.000Z"],
    ["Europe/Luxembourg", "2026-10-25T00:59:59.999Z"],
    ["Europe/Luxembourg", "2026-10-25T01:00:00.000Z"],
    // Lord Howe shifts by 30 minutes at 15:00/15:30 UTC: the transition is inside a UTC hour (Intl fallback).
    ["Australia/Lord_Howe", "2026-04-04T14:59:59.000Z"],
    ["Australia/Lord_Howe", "2026-04-04T15:00:00.000Z"],
    ["Australia/Lord_Howe", "2026-04-04T15:29:59.000Z"],
    ["Australia/Lord_Howe", "2026-04-04T15:30:00.000Z"],
    ["Australia/Lord_Howe", "2026-10-03T15:59:59.000Z"],
    ["Australia/Lord_Howe", "2026-10-03T16:00:00.000Z"],
    // Historical offsets with seconds, and far years (Intl path).
    ["Europe/Luxembourg", "1900-06-01T12:00:00.000Z"],
    ["Europe/Luxembourg", "0900-06-01T12:00:00.000Z"],
    ["UTC", "9999-12-31T23:59:59.000Z"],
  ])("%s at %s", (timeZone, iso) => {
    const date = new Date(iso);
    expect(zonedParts(date, timeZone)).toEqual(reference(date, timeZone));
    // Second call: served from the hour cache when the hour has no transition; same answer.
    expect(zonedParts(date, timeZone)).toEqual(reference(date, timeZone));
  });

  it("keeps the day boundaries of Luxembourg (winter and summer)", () => {
    expect(zonedMidnight(2026, 12, 2).toISOString()).toBe("2026-12-01T23:00:00.000Z");
    expect(zonedMidnight(2026, 7, 2).toISOString()).toBe("2026-07-01T22:00:00.000Z");
    expect(dayBounds(new Date("2026-12-01T23:30:00.000Z"))).toEqual({ start: new Date("2026-12-01T23:00:00.000Z"), end: new Date("2026-12-02T23:00:00.000Z") });
  });
});
