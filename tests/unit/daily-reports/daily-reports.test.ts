/**
 * Site journal: pure helpers (counts, problem flag, month / range rules, lock rules, file names), the upsert
 * validator, and EN/FR parity of lib/i18n/daily-report-messages.ts.
 */
import { describe, expect, it } from "vitest";

import {
  canDeleteReport,
  canEditReport,
  canUnlockReport,
  checkRange,
  cleanText,
  dailyReportPdfFileName,
  daysOfMonth,
  hasProblems,
  isFutureDay,
  monthBounds,
  monthLeadingBlanks,
  rangeLength,
  shiftMonth,
  staffCount,
  temperatureText,
} from "@/lib/daily-reports/helpers";
import { dailyReportMessages } from "@/lib/i18n/daily-report-messages";
import { translate } from "@/lib/i18n/messages";
import {
  dailyReportListQuerySchema,
  upsertDailyReportSchema,
} from "@/validators/daily-report.schema";

describe("staffCount / hasProblems", () => {
  it("adds company staff and subcontractor headcounts", () => {
    expect(
      staffCount({
        staff: [1, 2, 3],
        subcontractors: [{ headcount: 4 }, { headcount: 2 }],
      }),
    ).toEqual({ company: 3, subcontractors: 6, total: 9 });
    expect(staffCount({})).toEqual({ company: 0, subcontractors: 0, total: 0 });
    expect(
      staffCount({
        subcontractors: [
          { headcount: -3 },
          { headcount: null },
          { headcount: 2.7 },
        ],
      }).subcontractors,
    ).toBe(2);
  });
  it("flags a problem text or a weather stoppage", () => {
    expect(hasProblems({ problems: "  " })).toBe(false);
    expect(hasProblems({ problems: "Fuite" })).toBe(true);
    expect(
      hasProblems({ problems: null, weatherStoppage: { stopped: true } }),
    ).toBe(true);
  });
});

describe("months and ranges", () => {
  it("month bounds, shift, days and leading blanks", () => {
    expect(monthBounds("2026-02")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(monthBounds("2024-02")).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
    });
    expect(monthBounds("2026-13")).toBeNull();
    expect(monthBounds("bad")).toBeNull();
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(daysOfMonth("2026-12")).toHaveLength(31);
    expect(daysOfMonth("x")).toEqual([]);
    // 1 Dec 2026 is a Tuesday → one blank before it (Monday first).
    expect(monthLeadingBlanks("2026-12")).toBe(1);
  });
  it("checks a range: valid days, order, at most 92 days", () => {
    expect(rangeLength("2026-12-01", "2026-12-01")).toBe(1);
    expect(checkRange("2026-12-01", "2026-12-31")).toEqual({
      ok: true,
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(checkRange("2026-12-31", "2026-12-01")).toEqual({
      ok: false,
      reason: "order",
    });
    expect(checkRange("2026-02-30", "2026-03-01")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(checkRange("2026-01-01", "2026-12-31")).toEqual({
      ok: false,
      reason: "tooLong",
    });
  });
  it("refuses future days only", () => {
    expect(isFutureDay("2026-12-18", "2026-12-17")).toBe(true);
    expect(isFutureDay("2026-12-17", "2026-12-17")).toBe(false);
  });
});

describe("lock rules", () => {
  const author = { userId: "a", canManage: false };
  it("edits drafts only; deletes drafts by author or manager; unlocks validated by manager", () => {
    expect(canEditReport({ status: "draft" })).toBe(true);
    expect(canEditReport({ status: "validated" })).toBe(false);
    expect(canDeleteReport({ status: "draft", authorId: "a" }, author)).toBe(
      true,
    );
    expect(canDeleteReport({ status: "draft", authorId: "b" }, author)).toBe(
      false,
    );
    expect(
      canDeleteReport(
        { status: "draft", authorId: "b" },
        { userId: "m", canManage: true },
      ),
    ).toBe(true);
    expect(
      canDeleteReport(
        { status: "validated", authorId: "a" },
        { userId: "a", canManage: true },
      ),
    ).toBe(false);
    expect(canUnlockReport({ status: "validated" }, { canManage: true })).toBe(
      true,
    );
    expect(canUnlockReport({ status: "validated" }, { canManage: false })).toBe(
      false,
    );
    expect(canUnlockReport({ status: "draft" }, { canManage: true })).toBe(
      false,
    );
  });
});

describe("text helpers", () => {
  it("cleans text, formats temperatures and file names", () => {
    expect(cleanText("  ")).toBeNull();
    expect(cleanText(" ok ")).toBe("ok");
    expect(temperatureText(5, 12)).toBe("5 / 12 °C");
    expect(temperatureText(null, 12)).toBe("12 °C");
    expect(temperatureText(3, 3)).toBe("3 °C");
    expect(temperatureText(null, undefined)).toBeNull();
    expect(temperatureText(3, 8.5, "fr")).toBe("3 / 8,5 °C");
    expect(dailyReportPdfFileName("PRJ/2026 01", "2026-12-17")).toBe(
      "journal-PRJ-2026-01-2026-12-17.pdf",
    );
    expect(dailyReportPdfFileName(null, "2026-12-01", "2026-12-31")).toBe(
      "journal-projet-2026-12-01_2026-12-31.pdf",
    );
  });
});

describe("upsertDailyReportSchema", () => {
  it("applies defaults, accepts comma decimals and drops hours without a stoppage", () => {
    const parsed = upsertDailyReportSchema.parse({
      weather: { condition: "rain", temperatureMin: "2,5", temperatureMax: "" },
      weatherStoppage: { stopped: false, hours: 3 },
      workDone: "  ",
    });
    expect(parsed.weather).toEqual({
      condition: "rain",
      temperatureMin: 2.5,
      temperatureMax: null,
    });
    expect(parsed.weatherStoppage).toEqual({ stopped: false, hours: null });
    expect(parsed.workDone).toBeNull();
    expect(parsed.staffUserIds).toEqual([]);
    expect(upsertDailyReportSchema.parse({}).weather.condition).toBeNull();
  });
  it("refuses unknown weather, min > max, too many hours and bad headcounts", () => {
    expect(
      upsertDailyReportSchema.safeParse({ weather: { condition: "tornado" } })
        .success,
    ).toBe(false);
    const order = upsertDailyReportSchema.safeParse({
      weather: { condition: null, temperatureMin: 10, temperatureMax: 2 },
    });
    expect(order.success).toBe(false);
    expect(order.error?.issues[0].path).toEqual(["weather", "temperatureMax"]);
    expect(
      upsertDailyReportSchema.safeParse({
        weatherStoppage: { stopped: true, hours: 30 },
      }).success,
    ).toBe(false);
    expect(
      upsertDailyReportSchema.safeParse({
        subcontractors: [{ name: "Elec SA", headcount: 0 }],
      }).success,
    ).toBe(false);
    expect(
      upsertDailyReportSchema.safeParse({
        subcontractors: [{ name: " ", headcount: 2 }],
      }).success,
    ).toBe(false);
    expect(
      upsertDailyReportSchema.safeParse({ staffUserIds: ["nope"] }).success,
    ).toBe(false);
  });
  it("list query needs a month or a from/to pair", () => {
    expect(
      dailyReportListQuerySchema.safeParse({ month: "2026-12" }).success,
    ).toBe(true);
    expect(
      dailyReportListQuerySchema.safeParse({
        from: "2026-12-01",
        to: "2026-12-05",
      }).success,
    ).toBe(true);
    expect(
      dailyReportListQuerySchema.safeParse({ from: "2026-12-01" }).success,
    ).toBe(false);
    expect(
      dailyReportListQuerySchema.safeParse({ month: "2026-13" }).success,
    ).toBe(false);
  });
});

function flatten(
  value: unknown,
  prefix = "",
  out: Record<string, unknown> = {},
): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value))
      flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else out[prefix] = value;
  return out;
}
const placeholders = (text: unknown) =>
  typeof text === "string"
    ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    : [];

describe("dailyReportMessages EN/FR parity", () => {
  const en = flatten(dailyReportMessages.en);
  const fr = flatten(dailyReportMessages.fr);
  it("same key paths, non-empty leaves, same placeholders", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    expect(
      [...Object.values(en), ...Object.values(fr)].filter(
        (value) => typeof value !== "string" || !value.trim(),
      ),
    ).toEqual([]);
    expect(
      Object.keys(en).filter(
        (key) =>
          JSON.stringify(placeholders(en[key])) !==
          JSON.stringify(placeholders(fr[key])),
      ),
    ).toEqual([]);
  });
  it("is merged into the translations (FR primary)", () => {
    expect(translate("fr", "dailyReports.ui.title")).toBe(
      "Journal de chantier",
    );
    expect(translate("en", "dailyReports.weather.frost")).toBe("Frost");
  });
});
