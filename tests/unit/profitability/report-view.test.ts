import { describe, expect, it } from "vitest";

import { buildReportCsv, csvCell, periodToRange, sortReportRows } from "@/lib/profitability/report-view";

const row = (key: string, label: string, margin: number, marginPct: number | null) => ({ key, label, revenue: 0, totalCost: 0, margin, marginPct, labourHours: 0, contractValue: null, projectedMargin: null });

describe("M03/F6 profitability report helpers", () => {
  it("periodToRange turns a period into an inclusive day range", () => {
    expect(periodToRange({ kind: "year", year: 2026 })).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodToRange({ kind: "month", year: 2026, month: 2 })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodToRange({ kind: "custom", startDate: "2026-03-05", endDate: "2026-03-05" })).toEqual({ from: "2026-03-05", to: "2026-03-05" });
  });

  it("periodToRange returns null for an incomplete or reversed custom period", () => {
    expect(periodToRange({ kind: "custom", startDate: "2026-03-05" })).toBeNull();
    expect(periodToRange({ kind: "custom", startDate: "2026-03-05", endDate: "2026-03-01" })).toBeNull();
  });

  it("sortReportRows sorts numbers both ways with null percentages last, and labels by collation", () => {
    const rows = [row("a", "Écurie", 10, null), row("b", "atelier", -5, -10), row("c", "Bureau 10", 30, 20), row("d", "Bureau 9", 0, 0)];
    expect(sortReportRows(rows, "margin", "desc", "fr").map((r) => r.key)).toEqual(["c", "a", "d", "b"]);
    expect(sortReportRows(rows, "marginPct", "asc", "fr").map((r) => r.key)).toEqual(["b", "d", "c", "a"]);
    expect(sortReportRows(rows, "marginPct", "desc", "fr").map((r) => r.key)).toEqual(["c", "d", "b", "a"]);
    expect(sortReportRows(rows, "label", "asc", "fr").map((r) => r.key)).toEqual(["b", "d", "c", "a"]);
    expect(rows[0].key).toBe("a");
  });

  it("csvCell quotes separators and neutralises spreadsheet formulas", () => {
    expect(csvCell("Plain")).toBe("Plain");
    expect(csvCell('Say "hi", ok')).toBe('"Say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
  });

  it("buildReportCsv writes a BOM, the header line and one line per row", () => {
    const csv = buildReportCsv<{ name: string; value: number }>(
      [
        { header: "Projet", value: (r) => r.name },
        { header: "Marge", value: (r) => r.value },
      ],
      [{ name: "Villa; Nord", value: 12.5 }]
    );
    expect(csv).toBe('﻿Projet,Marge\n"Villa; Nord",12.5');
  });
});
