/**
 * M03/T1: remaining branches of the M03 pure helpers (ICS builder, calendar feed rules, stripFinancials, share-link
 * status, report sorting, time grid).
 */
import { describe, expect, it } from "vitest";

import { buildIcs } from "@/lib/calendar/ics";
import { isCalendarSource } from "@/lib/calendar/feed-rules";
import { stripFinancials } from "@/lib/financials/strip";
import { sortReportRows } from "@/lib/profitability/report-view";
import { shareLinkStatus } from "@/lib/share/token";
import { buildDayCells, planWeekSave } from "@/lib/time-entries/week";

describe("M03/T1 branch coverage", () => {
  it("buildIcs writes a timed event (end before start clamps to the start) with description, location and URL", () => {
    const start = new Date("2026-12-07T09:00:00.000Z");
    const ics = buildIcs({
      calendarName: "Roby",
      now: new Date("2026-12-01T00:00:00.000Z"),
      items: [{ uid: "e1@roby", title: "Site visit", start, end: new Date("2026-12-07T08:00:00.000Z"), allDay: false, description: "Bring plans", location: "Esch, Rue 1", url: "https://app.example/calendar?event=e1" }],
    });
    expect(ics).toContain("DTSTART:20261207T090000Z");
    expect(ics).toContain("DTEND:20261207T090000Z");
    expect(ics).toContain("DESCRIPTION:Bring plans");
    expect(ics).toContain("LOCATION:Esch\\, Rue 1");
    expect(ics).toContain("URL:https://app.example/calendar?event=e1");
  });

  it("isCalendarSource accepts known sources only", () => {
    expect(isCalendarSource("event")).toBe(true);
    expect(isCalendarSource("nope")).toBe(false);
    expect(isCalendarSource(3)).toBe(false);
  });

  it("stripFinancials leaves non-object paths alone and never mutates the input", () => {
    const doc = { name: "Villa", budget: null, nested: [{ amountExclTax: 5, label: "x" }] };
    const stripped = stripFinancials("project", doc, false) as Record<string, unknown>;
    expect(stripped.name).toBe("Villa");
    expect((stripped.nested as Array<Record<string, unknown>>)[0]).toEqual({ label: "x" });
    expect(doc.nested[0].amountExclTax).toBe(5);
  });

  it("shareLinkStatus: revoked > expired > exhausted > active (no limit = never exhausted)", () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    const future = "2026-12-02T00:00:00.000Z";
    expect(shareLinkStatus({ expiresAt: future, revokedAt: now }, now)).toBe("revoked");
    expect(shareLinkStatus({ expiresAt: "2026-12-01T11:00:00.000Z" }, now)).toBe("expired");
    expect(shareLinkStatus({ expiresAt: future, maxDownloads: 2, downloadCount: 2 }, now)).toBe("exhausted");
    expect(shareLinkStatus({ expiresAt: future, maxDownloads: 2 }, now)).toBe("active");
    expect(shareLinkStatus({ expiresAt: future, maxDownloads: null, downloadCount: 50 }, now)).toBe("active");
  });

  it("sortReportRows keeps two null percentages in place", () => {
    const rows = [
      { key: "a", label: "A", revenue: 0, totalCost: 0, margin: 0, marginPct: null, labourHours: 0, contractValue: null, projectedMargin: null },
      { key: "b", label: "B", revenue: 0, totalCost: 0, margin: 0, marginPct: null, labourHours: 0, contractValue: null, projectedMargin: null },
    ];
    expect(sortReportRows(rows, "marginPct", "desc", "en").map((row) => row.key)).toEqual(["a", "b"]);
    const mixed = [{ ...rows[0], key: "n", marginPct: 5 }, { ...rows[1], key: "m", marginPct: null }];
    expect(sortReportRows(mixed, "marginPct", "desc", "en").map((row) => row.key)).toEqual(["n", "m"]);
  });

  it("time grid: an entry without a note, and a 'single' cell without an entry id is skipped", () => {
    const [cell] = buildDayCells(["2026-11-30"], [{ _id: "x", date: "2026-11-30", hours: 2, editable: true }], "2026-12-01");
    expect(cell.note).toBeNull();
    expect(planWeekSave([{ day: "2026-11-30", hours: 2, mode: "single", entryId: null, note: null }], { "2026-11-30": 3 })).toEqual([]);
    expect(planWeekSave([{ day: "2026-12-01", hours: 1, mode: "new", entryId: null, note: null }], { "2026-12-01": 0 })).toEqual([]);
  });
});
