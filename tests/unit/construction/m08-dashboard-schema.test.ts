/**
 * M08/B3 (T1): query schema of GET /api/construction/dashboard (validators/construction-dashboard.schema.ts):
 * defaults, every filter's bounds, the status list / "all", the period rules of lib/financial-periods.ts (with the
 * from / to aliases), unknown keys rejected, repeated keys rejected, and the test-only asOf (an unknown key unless the
 * route allows it, M08-D5).
 */
import { describe, expect, it } from "vitest";

import { ALL_DASHBOARD_STATUSES, DEFAULT_DASHBOARD_STATUSES } from "@/lib/construction/dashboard-types";
import { createI18nKey } from "@/lib/i18n/messages";
import { constructionDashboardQuerySchema, parseConstructionDashboardQuery } from "@/validators/construction-dashboard.schema";

const prod = constructionDashboardQuerySchema({ allowAsOf: false });
const test = constructionDashboardQuerySchema({ allowAsOf: true });
const key = (name: string) => createI18nKey(`construction.errors.${name}`);

function firstError(raw: Record<string, unknown>, schema = prod) {
  const result = schema.safeParse(raw);
  expect(result.success, JSON.stringify(raw)).toBe(false);
  return result.success ? null : { message: result.error.issues[0].message, path: result.error.issues[0].path.join(".") };
}

describe("defaults", () => {
  it("no parameter: default statuses, no period (current month of asOf), page 1, 20 rows, sort endDate asc", () => {
    expect(prod.parse({})).toEqual({
      period: null,
      status: [...DEFAULT_DASHBOARD_STATUSES],
      supervisorId: null,
      clientId: null,
      search: null,
      upcomingDays: 30,
      behindThresholdPts: 10,
      page: 1,
      limit: 20,
      sort: "endDate",
      order: "asc",
      schedule: null,
      asOf: null,
    });
  });

  it("empty strings are 'not given'", () => {
    expect(prod.parse({ status: "", supervisorId: "", search: "  ", limit: "" })).toMatchObject({ status: [...DEFAULT_DASHBOARD_STATUSES], supervisorId: null, search: null, limit: 20 });
  });

  it.each([
    ["endDate", "asc"],
    ["name", "asc"],
    ["progressPct", "desc"],
    ["contractualHT", "desc"],
    ["completedNotInvoicedHT", "desc"],
  ])("sort %s defaults to %s; an explicit order wins", (sort, order) => {
    expect(prod.parse({ sort }).order).toBe(order);
    expect(prod.parse({ sort, order: order === "asc" ? "desc" : "asc" }).order).toBe(order === "asc" ? "desc" : "asc");
  });
});

describe("filters", () => {
  it("status: comma list of real statuses in canonical order, duplicates merged; all = every status but cancelled", () => {
    expect(prod.parse({ status: "on_hold,planned,planned" }).status).toEqual(["planned", "on_hold"]);
    expect(prod.parse({ status: "cancelled" }).status).toEqual(["cancelled"]);
    expect(prod.parse({ status: "all" }).status).toEqual([...ALL_DASHBOARD_STATUSES]);
    expect(prod.parse({ status: " in_progress , completed " }).status).toEqual(["in_progress", "completed"]);
  });

  it.each(["active", "planned,unknown", ",", "x".repeat(201)])("status %s → 400 invalidStatus", (status) => {
    expect(firstError({ status })?.message).toBe(key("invalidStatus"));
  });

  it("ObjectIds", () => {
    expect(prod.parse({ supervisorId: "64b0000000000000000000ff", clientId: "64B0000000000000000000AA" })).toMatchObject({ supervisorId: "64b0000000000000000000ff", clientId: "64B0000000000000000000AA" });
    expect(firstError({ supervisorId: "nope" })).toEqual({ message: key("invalidId"), path: "supervisorId" });
    expect(firstError({ clientId: "64b0000000000000000000f" })).toEqual({ message: key("invalidId"), path: "clientId" });
  });

  it("search: trimmed, ≤ 100 characters", () => {
    expect(prod.parse({ search: "  Kirch  " }).search).toBe("Kirch");
    expect(firstError({ search: "x".repeat(101) })?.message).toBe(key("invalidSearch"));
  });

  it.each([
    ["upcomingDays", "1", "90", ["0", "91", "1.5", "-1", "abc"], "invalidUpcomingDays"],
    ["behindThresholdPts", "1", "50", ["0", "51", "2e1"], "invalidThreshold"],
    ["limit", "1", "100", ["0", "101"], "invalidLimit"],
    ["page", "1", "100000", ["0", "100001"], "invalidPage"],
  ] as const)("%s accepts %s…%s and rejects out of range / non-integers", (name, min, max, bad, message) => {
    expect(prod.parse({ [name]: min })[name]).toBe(Number(min));
    expect(prod.parse({ [name]: max })[name]).toBe(Number(max));
    for (const value of bad) expect(firstError({ [name]: value })).toEqual({ message: key(message), path: name });
  });

  it("schedule (M08-D13): only 'delayed'", () => {
    expect(prod.parse({ schedule: "delayed" }).schedule).toBe("delayed");
    expect(prod.parse({ schedule: "" }).schedule).toBeNull();
    expect(firstError({ schedule: "late" })).toEqual({ message: key("invalidSchedule"), path: "schedule" });
  });

  it("sort / order enums", () => {
    expect(firstError({ sort: "budget" })).toEqual({ message: key("invalidSort"), path: "sort" });
    expect(firstError({ order: "up" })).toEqual({ message: key("invalidOrder"), path: "order" });
  });
});

describe("period (lib/financial-periods.ts parameters)", () => {
  it("month / quarter / year selections", () => {
    expect(prod.parse({ period: "month", year: "2026", month: "12" }).period).toEqual({ kind: "month", year: 2026, month: 12 });
    expect(prod.parse({ period: "month" }).period).toEqual({ kind: "month" });
    expect(prod.parse({ period: "quarter", year: "2026", quarter: "4" }).period).toEqual({ kind: "quarter", year: 2026, quarter: 4 });
    expect(prod.parse({ period: "year", year: "2026" }).period).toEqual({ kind: "year", year: 2026 });
  });

  it("custom with startDate / endDate or the from / to aliases", () => {
    expect(prod.parse({ period: "custom", startDate: "2026-01-01", endDate: "2026-12-31" }).period).toEqual({ kind: "custom", startDate: "2026-01-01", endDate: "2026-12-31" });
    expect(prod.parse({ period: "custom", from: "2026-02-01", to: "2026-02-01" }).period).toEqual({ kind: "custom", startDate: "2026-02-01", endDate: "2026-02-01" });
  });

  it.each([
    [{ period: "week" }, "invalidPeriod", "period"],
    [{ period: "month", month: "13" }, "invalidPeriod", "month"],
    [{ period: "quarter", quarter: "5" }, "invalidPeriod", "quarter"],
    [{ period: "year", year: "1999" }, "invalidPeriod", "year"],
    [{ year: "2026" }, "invalidPeriod", "period"],
    [{ period: "month", quarter: "1" }, "invalidPeriod", "period"],
    [{ period: "year", month: "1" }, "invalidPeriod", "period"],
    [{ period: "quarter", month: "1" }, "invalidPeriod", "period"],
    [{ period: "month", startDate: "2026-01-01" }, "invalidPeriod", "period"],
    [{ period: "custom", startDate: "2026-01-01" }, "invalidPeriod", "endDate"],
    [{ period: "custom", endDate: "2026-01-01" }, "invalidPeriod", "startDate"],
    [{ period: "custom", startDate: "2026-01-01", endDate: "2026-01-01", year: "2026" }, "invalidPeriod", "period"],
    [{ period: "custom", startDate: "2026-02-30", endDate: "2026-03-01" }, "invalidDate", "startDate"],
    [{ period: "custom", startDate: "2026-03-02", endDate: "2026-03-01" }, "endBeforeStart", "endDate"],
    [{ period: "custom", startDate: "2000-01-01", endDate: "2026-03-01" }, "invalidPeriod", "endDate"],
    [{ period: "custom", startDate: "2026-01-01", from: "2026-01-01", endDate: "2026-02-01" }, "invalidPeriod", "from"],
  ])("%j → 400 %s on %s", (raw, message, path) => {
    expect(firstError(raw)).toEqual({ message: key(message), path });
  });
});

describe("unknown / repeated keys and the test-only asOf", () => {
  it("an unknown key → 400 unknownParam", () => {
    expect(firstError({ foo: "1" })?.message).toBe(key("unknownParam"));
  });

  it("asOf is an unknown key outside test servers", () => {
    expect(firstError({ asOf: "2026-12-15T12:00:00.000Z" })?.message).toBe(key("unknownParam"));
  });

  it("on test servers asOf accepts an ISO datetime (with offset) or a day (12:00 UTC)", () => {
    expect(test.parse({ asOf: "2026-12-15T12:00:00.000Z" }).asOf?.toISOString()).toBe("2026-12-15T12:00:00.000Z");
    expect(test.parse({ asOf: "2026-12-15T13:00:00+01:00" }).asOf?.toISOString()).toBe("2026-12-15T12:00:00.000Z");
    expect(test.parse({ asOf: "2026-12-15" }).asOf?.toISOString()).toBe("2026-12-15T12:00:00.000Z");
    expect(test.parse({}).asOf).toBeNull();
    expect(firstError({ asOf: "yesterday" }, test)).toEqual({ message: key("invalidAsOf"), path: "asOf" });
  });

  it("parseConstructionDashboardQuery: URLSearchParams, a repeated key → 400 on that field", () => {
    const ok = parseConstructionDashboardQuery(new URLSearchParams("status=planned&limit=5"), { allowAsOf: false });
    expect(ok.success && ok.data).toMatchObject({ status: ["planned"], limit: 5 });
    const repeated = parseConstructionDashboardQuery(new URLSearchParams("status=planned&status=on_hold"), { allowAsOf: false });
    expect(repeated.success).toBe(false);
    expect(repeated.success ? null : repeated.error.issues[0]).toMatchObject({ path: ["status"], message: key("invalidStatus") });
  });
});
