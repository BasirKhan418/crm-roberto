/**
 * M03/T7 (D69): the latency runner resolves placeholders in tests/perf/budgets.json paths.
 * M04/T7 (D40): perf tender rows/CSV, upload bodies, connection split and CLS session windows.
 */
import { describe, expect, it } from "vitest";

import { runTenderPipeline } from "@/lib/tenders/pipeline";
import {
  cumulativeLayoutShift,
  luxembourgMonthRange,
  PERF_CYCLE_TASKS,
  PERF_ICS_TOKEN,
  PERF_RECORD_SETS,
  PERF_TENDER_ROWS,
  perfObjectIdHex,
  perfTenderCsv,
  perfTenderRows,
  perfUploadCsv,
  resolvePerfPath,
  splitAmongConnections,
} from "@/tests/perf/perf-ids";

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

// M04/T7 helpers.

describe("perfTenderRows", () => {
  const rows = perfTenderRows();

  it("has 2,000 rows in lots of 1 section, 48 items and 1 note", () => {
    expect(rows).toHaveLength(PERF_TENDER_ROWS);
    expect(rows.filter((row) => row.kind === "section")).toHaveLength(40);
    expect(rows.filter((row) => row.kind === "item")).toHaveLength(40 * 48);
    expect(rows.filter((row) => row.kind === "note")).toHaveLength(40);
    expect(rows.slice(0, 3).map((row) => [row.kind, row.number, row.level])).toEqual([
      ["section", "1", 0],
      ["item", "1.1", 1],
      ["item", "1.2", 1],
    ]);
    expect(rows[49]).toMatchObject({ kind: "note", number: null, level: 1 });
    expect(rows[1999]).toMatchObject({ kind: "note" });
    expect(rows[1998]).toMatchObject({ kind: "item", number: "40.48" });
  });

  it("gives every item a unit and a positive quantity, and nothing else a quantity", () => {
    for (const row of rows) {
      if (row.kind === "item") {
        expect(row.unit).not.toBeNull();
        expect(row.quantity).toBeGreaterThan(0);
      } else {
        expect(row.quantity).toBeNull();
      }
    }
  });
});

describe("perfTenderCsv", () => {
  it("is read back by the real CSV extraction as exactly the seeded rows, in order", async () => {
    const rows = perfTenderRows();
    const result = await runTenderPipeline({
      sourceType: "csv",
      mimeType: "text/csv",
      fileName: "perf-big-dpgf.csv",
      bytes: Buffer.from(perfTenderCsv(rows), "utf8"),
      aiEnabled: false,
    });
    expect(result.rows.map((row) => [row.kind, row.number, row.level, row.description, row.unit, row.quantity])).toEqual(
      rows.map((row) => [row.kind, row.number, row.level, row.description, row.unit, row.quantity])
    );
  });
});

describe("perfUploadCsv", () => {
  it("differs per tag (distinct sha256, no duplicate warning)", () => {
    expect(perfUploadCsv("a-1")).not.toBe(perfUploadCsv("a-2"));
    expect(perfUploadCsv("a-1").split("\n")).toHaveLength(4);
  });
});

describe("splitAmongConnections", () => {
  it("deals items round-robin and leaves out empty owners", () => {
    expect(splitAmongConnections([1, 2, 3, 4, 5], 2)).toEqual([
      [1, 3, 5],
      [2, 4],
    ]);
    expect(splitAmongConnections([1, 2], 20)).toEqual([[1], [2]]);
    expect(splitAmongConnections([], 3)).toEqual([]);
    expect(splitAmongConnections([1, 2], 0)).toEqual([[1, 2]]);
  });
});

describe("cumulativeLayoutShift", () => {
  it("is 0 without shifts", () => {
    expect(cumulativeLayoutShift([])).toBe(0);
  });

  it("sums shifts less than 1 s apart into one window", () => {
    expect(cumulativeLayoutShift([{ startTime: 100, value: 0.02 }, { startTime: 900, value: 0.03 }])).toBeCloseTo(0.05);
  });

  it("starts a new window after a 1 s gap and keeps the largest window", () => {
    expect(
      cumulativeLayoutShift([
        { startTime: 100, value: 0.02 },
        { startTime: 1_200, value: 0.04 },
        { startTime: 1_500, value: 0.01 },
      ])
    ).toBeCloseTo(0.05);
  });

  it("caps a window at 5 s", () => {
    const shifts = Array.from({ length: 12 }, (_, index) => ({ startTime: index * 600, value: 0.01 }));
    // 0 … 4800 ms fit in the first window (9 shifts); 5400 starts a new one.
    expect(cumulativeLayoutShift(shifts)).toBeCloseTo(0.09);
  });

  it("ignores shifts that follow user input", () => {
    expect(cumulativeLayoutShift([{ startTime: 100, value: 0.5, hadRecentInput: true }, { startTime: 200, value: 0.01 }])).toBeCloseTo(0.01);
  });
});
