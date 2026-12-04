/**
 * M08/F1–F2 (T1): the /construction page's pure URL ↔ filters ↔ API helpers (lib/construction/dashboard-query.ts):
 * defaults omitted from the URL, invalid URL values dropped, asOf forwarded unchanged (M08-D12), quick toggles,
 * sort cycling, money sorts hidden without financials, the "Delayed" client-side view and the progress bar maths.
 */
import { describe, expect, it } from "vitest";

import {
  activeKpiAction,
  applyQuickToggle,
  buildDashboardApiParams,
  buildDashboardPageParams,
  countActiveFilters,
  DEFAULT_PAGE_FILTERS,
  displayedPeriod,
  formatDashboardDay,
  formatDashboardInstant,
  formatPeriodLabel,
  formatStatusParam,
  isQuickToggleOn,
  nextSort,
  parseDashboardPageParams,
  parseStatusParam,
  progressBar,
  projectsView,
  resetFilters,
  roundPct,
  rowsCarryMoney,
  sortsFor,
  withFilters,
} from "@/lib/construction/dashboard-query";
import type { DashboardProjectRow } from "@/lib/construction/dashboard-types";

const ID = "a".repeat(24);
const ID2 = "b".repeat(24);
const parse = (query: string) => parseDashboardPageParams(new URLSearchParams(query));

function row(id: string, scheduleStatus: DashboardProjectRow["scheduleStatus"], money = false): DashboardProjectRow {
  return {
    projectId: id,
    number: `P-${id}`,
    name: id,
    clientName: null,
    supervisor: null,
    status: "in_progress",
    startDate: null,
    endDate: null,
    progressPct: 10,
    expectedPct: 20,
    scheduleStatus,
    teamCount: 0,
    absentCount: 0,
    alertsCount: 0,
    href: `/projects/${id}`,
    ...(money ? { contractualHT: 100, completedHT: 10, invoicedHT: 0, completedNotInvoicedHT: 10 } : {}),
  };
}

describe("status param", () => {
  it("parses the default, all, comma lists; drops unknown values", () => {
    expect(parseStatusParam(null)).toEqual(["planned", "in_progress", "on_hold"]);
    expect(parseStatusParam("all")).toEqual(["draft", "planned", "in_progress", "on_hold", "completed"]);
    expect(parseStatusParam("completed, planned,bogus")).toEqual(["planned", "completed"]);
    expect(parseStatusParam("bogus")).toEqual(["planned", "in_progress", "on_hold"]);
  });

  it("formats default → null, every non-cancelled → all, else a sorted list", () => {
    expect(formatStatusParam(["on_hold", "planned", "in_progress"])).toBeNull();
    expect(formatStatusParam([])).toBeNull();
    expect(formatStatusParam(["completed", "draft", "planned", "in_progress", "on_hold"])).toBe("all");
    expect(formatStatusParam(["cancelled", "planned"])).toBe("planned,cancelled");
  });
});

describe("parseDashboardPageParams", () => {
  it("empty URL → defaults (no period: the API picks the month of asOf)", () => {
    expect(parse("")).toEqual(DEFAULT_PAGE_FILTERS);
  });

  it("reads every key and validates ids, sort, order and page", () => {
    const filters = parse(`period=quarter&year=2026&quarter=4&status=all&supervisorId=${ID}&clientId=${ID2}&search=%20Villa%20&sort=progressPct&order=desc&page=3&delayed=1&asOf=2026-12-15T12:00:00.000Z&upcomingDays=10&behindThresholdPts=5`);
    expect(filters).toEqual({
      period: { kind: "quarter", year: 2026, quarter: 4 },
      status: ["draft", "planned", "in_progress", "on_hold", "completed"],
      supervisorId: ID,
      clientId: ID2,
      search: "Villa",
      sort: "progressPct",
      order: "desc",
      page: 3,
      delayed: true,
      passThrough: { asOf: "2026-12-15T12:00:00.000Z", upcomingDays: "10", behindThresholdPts: "5" },
    });
  });

  it("drops malformed values", () => {
    const filters = parse("supervisorId=nope&clientId=123&sort=price&order=up&page=-2&delayed=yes&search=%20%20");
    expect(filters.supervisorId).toBeNull();
    expect(filters.clientId).toBeNull();
    expect(filters.sort).toBeNull();
    expect(filters.order).toBeNull();
    expect(filters.page).toBe(1);
    expect(filters.delayed).toBe(false);
    expect(filters.search).toBeNull();
    expect(parse("order=asc").order).toBeNull(); // order without sort is meaningless
    expect(parse(`search=${"x".repeat(150)}`).search).toHaveLength(100);
  });
});

describe("page and API params", () => {
  it("defaults → empty query; asOf kept on both", () => {
    expect(buildDashboardPageParams(DEFAULT_PAGE_FILTERS).toString()).toBe("");
    expect(buildDashboardApiParams(DEFAULT_PAGE_FILTERS).toString()).toBe("");
    const frozen = parse("asOf=2026-12-15T12:00:00.000Z");
    expect(buildDashboardPageParams(frozen).get("asOf")).toBe("2026-12-15T12:00:00.000Z");
    expect(buildDashboardApiParams(frozen).get("asOf")).toBe("2026-12-15T12:00:00.000Z");
  });

  it("round-trips a full filter set through the page URL", () => {
    const query = `period=month&year=2026&month=12&status=planned%2Ccancelled&supervisorId=${ID}&clientId=${ID2}&search=Villa&sort=name&order=asc&page=2&delayed=1&asOf=x&upcomingDays=7&behindThresholdPts=20`;
    const filters = parse(query);
    expect(parse(buildDashboardPageParams(filters).toString())).toEqual(filters);
  });

  it("the API query: page only when > 1, sort without order when order is unset, no delayed key", () => {
    const api = buildDashboardApiParams({ ...DEFAULT_PAGE_FILTERS, page: 2, sort: "endDate" });
    expect(api.get("page")).toBe("2");
    expect(api.get("sort")).toBe("endDate");
    expect(api.has("order")).toBe(false);
    expect(api.has("delayed")).toBe(false);
    expect(api.has("limit")).toBe(false);
  });

  it("Delayed mode asks the API for limit 100, page 1 (the page paginates the delayed rows itself)", () => {
    const api = buildDashboardApiParams({ ...DEFAULT_PAGE_FILTERS, page: 3, delayed: true });
    expect(api.get("limit")).toBe("100");
    expect(api.has("page")).toBe(false);
  });

  it("custom period keys", () => {
    const api = buildDashboardApiParams({ ...DEFAULT_PAGE_FILTERS, period: { kind: "custom", startDate: "2026-01-01", endDate: "2026-01-31" } });
    expect(api.toString()).toBe("period=custom&startDate=2026-01-01&endDate=2026-01-31");
  });
});

describe("filter changes", () => {
  const frozen = { ...parse("asOf=T&page=4"), search: "x" };

  it("withFilters goes back to page 1 and keeps asOf", () => {
    const next = withFilters(frozen, { clientId: ID });
    expect(next.page).toBe(1);
    expect(next.clientId).toBe(ID);
    expect(next.passThrough.asOf).toBe("T");
    expect(withFilters(frozen, { page: 5 }).page).toBe(5);
  });

  it("resetFilters clears user filters but keeps asOf", () => {
    const next = resetFilters({ ...frozen, delayed: true, status: ["completed"] });
    expect({ ...next, passThrough: DEFAULT_PAGE_FILTERS.passThrough }).toEqual(DEFAULT_PAGE_FILTERS);
    expect(next.passThrough.asOf).toBe("T");
  });

  it("countActiveFilters counts each differing filter once", () => {
    expect(countActiveFilters(DEFAULT_PAGE_FILTERS)).toBe(0);
    expect(countActiveFilters({ ...DEFAULT_PAGE_FILTERS, period: { kind: "year", year: 2026 }, status: ["planned"], supervisorId: ID, clientId: ID, search: "a", delayed: true, sort: "name" })).toBe(6);
  });
});

describe("quick toggles", () => {
  it("Active / Upcoming set the status to in_progress / planned and toggle back to the default", () => {
    const active = applyQuickToggle(DEFAULT_PAGE_FILTERS, "active");
    expect(active.status).toEqual(["in_progress"]);
    expect(isQuickToggleOn(active, "active")).toBe(true);
    expect(isQuickToggleOn(active, "upcoming")).toBe(false);
    expect(applyQuickToggle(active, "active").status).toEqual(["planned", "in_progress", "on_hold"]);
    const upcoming = applyQuickToggle(active, "upcoming");
    expect(upcoming.status).toEqual(["planned"]);
    expect(isQuickToggleOn(upcoming, "upcoming")).toBe(true);
  });

  it("Delayed flips the client-side flag and goes back to page 1", () => {
    const on = applyQuickToggle({ ...DEFAULT_PAGE_FILTERS, page: 3 }, "delayed");
    expect(on.delayed).toBe(true);
    expect(on.page).toBe(1);
    expect(isQuickToggleOn(on, "delayed")).toBe(true);
    expect(applyQuickToggle(on, "delayed").delayed).toBe(false);
  });
});

describe("activeKpiAction", () => {
  it("Delayed > Active / Upcoming > money sort > none", () => {
    expect(activeKpiAction(DEFAULT_PAGE_FILTERS)).toBeNull();
    expect(activeKpiAction({ ...DEFAULT_PAGE_FILTERS, status: ["in_progress"], delayed: true })).toBe("delayed");
    expect(activeKpiAction({ ...DEFAULT_PAGE_FILTERS, status: ["in_progress"], sort: "contractualHT" })).toBe("active");
    expect(activeKpiAction({ ...DEFAULT_PAGE_FILTERS, status: ["planned"] })).toBe("upcoming");
    expect(activeKpiAction({ ...DEFAULT_PAGE_FILTERS, sort: "completedNotInvoicedHT" })).toBe("notInvoiced");
    expect(activeKpiAction({ ...DEFAULT_PAGE_FILTERS, sort: "contractualHT" })).toBe("contract");
    expect(activeKpiAction({ ...DEFAULT_PAGE_FILTERS, sort: "name" })).toBeNull();
  });
});

describe("sorting", () => {
  it("a new column starts at its natural order; the same column flips", () => {
    expect(nextSort(DEFAULT_PAGE_FILTERS, "name")).toMatchObject({ sort: "name", order: "asc" });
    expect(nextSort(DEFAULT_PAGE_FILTERS, "endDate")).toMatchObject({ sort: "endDate", order: "asc" });
    expect(nextSort(DEFAULT_PAGE_FILTERS, "contractualHT")).toMatchObject({ sort: "contractualHT", order: "desc" });
    expect(nextSort({ ...DEFAULT_PAGE_FILTERS, sort: "name", order: "asc" }, "name")).toMatchObject({ order: "desc" });
    expect(nextSort({ ...DEFAULT_PAGE_FILTERS, sort: "name", order: "desc" }, "name")).toMatchObject({ order: "asc" });
  });

  it("falls back to the sort the API echoed when the URL has none", () => {
    expect(nextSort(DEFAULT_PAGE_FILTERS, "endDate", { sort: "endDate", order: "asc" })).toMatchObject({ sort: "endDate", order: "desc" });
  });

  it("money sorts only with financials", () => {
    expect(sortsFor(true)).toEqual(["endDate", "progressPct", "contractualHT", "completedNotInvoicedHT", "name"]);
    expect(sortsFor(false)).toEqual(["endDate", "progressPct", "name"]);
  });
});

describe("displayedPeriod", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  const echo = (kind: "month" | "quarter" | "year" | "custom", startDate: string, endDateExclusive: string) => ({ kind, label: "", startDate, endDateExclusive });

  it("URL period wins", () => {
    expect(displayedPeriod({ ...DEFAULT_PAGE_FILTERS, period: { kind: "year", year: 2025 } }, echo("month", "2026-12-01T00:00:00.000Z", ""), now)).toEqual({ kind: "year", year: 2025 });
  });

  it("else the API echo (month, quarter, year, custom)", () => {
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, echo("month", "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"), now)).toEqual({ kind: "month", year: 2026, month: 12 });
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, echo("quarter", "2026-10-01", "2027-01-01"), now)).toEqual({ kind: "quarter", year: 2026, quarter: 4 });
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, echo("year", "2026-01-01", "2027-01-01"), now)).toEqual({ kind: "year", year: 2026 });
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, echo("custom", "2026-01-05", "2026-02-01"), now)).toEqual({ kind: "custom", startDate: "2026-01-05", endDate: "2026-01-31" });
  });

  it("else the month of now (no echo, unparsable echo)", () => {
    const fallback = { kind: "month", year: 2026, month: 12 };
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, undefined, now)).toEqual(fallback);
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, echo("month", "garbage", ""), now)).toEqual(fallback);
    expect(displayedPeriod(DEFAULT_PAGE_FILTERS, echo("custom", "2026-01-05", "garbage"), now)).toEqual(fallback);
  });
});

describe("projectsView", () => {
  const rows = [row("a", "on_track"), row("b", "behind"), row("c", "overdue")];
  const projects = { items: rows, pagination: { page: 2, total: 43, totalPages: 3 } };

  it("normal mode: the API page as is", () => {
    expect(projectsView(projects, { delayed: false, page: 2 })).toEqual({ items: rows, page: 2, totalPages: 3, total: 43 });
  });

  it("Delayed mode: behind + overdue rows only, paginated by 20 here", () => {
    expect(projectsView(projects, { delayed: true, page: 1 })).toEqual({ items: [rows[1], rows[2]], page: 1, totalPages: 1, total: 2 });
    const many = { items: Array.from({ length: 45 }, (_, index) => row(String(index), "behind")), pagination: { page: 1, total: 45, totalPages: 1 } };
    const page3 = projectsView(many, { delayed: true, page: 3 });
    expect(page3.items.map((item) => item.projectId)).toEqual(["40", "41", "42", "43", "44"]);
    expect(page3.totalPages).toBe(3);
    expect(projectsView(many, { delayed: true, page: 9 }).page).toBe(3);
    expect(projectsView({ items: [], pagination: { page: 1, total: 0, totalPages: 0 } }, { delayed: true, page: 2 })).toEqual({ items: [], page: 1, totalPages: 0, total: 0 });
  });
});

describe("presentation helpers", () => {
  it("rowsCarryMoney follows the presence of the money keys", () => {
    expect(rowsCarryMoney([row("a", "on_track")])).toBe(false);
    expect(rowsCarryMoney([row("a", "on_track", true)])).toBe(true);
    expect(rowsCarryMoney([])).toBe(false);
  });

  it("progressBar clamps to 0–100 and keeps a null marker", () => {
    expect(progressBar(61.2345, 73)).toEqual({ fill: 61.2345, marker: 73 });
    expect(progressBar(130, -5)).toEqual({ fill: 100, marker: 0 });
    expect(progressBar(Number.NaN, null)).toEqual({ fill: 0, marker: null });
  });

  it("roundPct keeps one decimal", () => {
    expect(roundPct(61.2345)).toBe(61.2);
    expect(roundPct(72.96)).toBe(73);
    expect(roundPct(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("date formatting", () => {
  it("formats a stored day in UTC (no timezone shift) per locale; null / invalid → null", () => {
    expect(formatDashboardDay("en", "2026-12-15")).toBe("15/12/2026");
    expect(formatDashboardDay("fr", "2026-01-08")).toBe("08/01/2026");
    expect(formatDashboardDay("en", "2026-12-15T00:00:00.000Z")).toBe("15/12/2026");
    expect(formatDashboardDay("en", null)).toBeNull();
    expect(formatDashboardDay("en", "garbage")).toBeNull();
  });

  it("formats the period chip label", () => {
    expect(formatPeriodLabel("en", { kind: "month", year: 2026, month: 12 })).toBe("December 2026");
    expect(formatPeriodLabel("fr", { kind: "month", year: 2026, month: 12 })).toBe("décembre 2026");
    expect(formatPeriodLabel("en", { kind: "quarter", year: 2026, quarter: 4 })).toBe("Q4 2026");
    expect(formatPeriodLabel("en", { kind: "year", year: 2026 })).toBe("2026");
    expect(formatPeriodLabel("en", { kind: "custom", startDate: "2026-01-01", endDate: "2026-01-31" })).toBe("01/01/2026 → 31/01/2026");
    expect(formatPeriodLabel("en", { kind: "custom" })).toBe("… → …");
    expect(formatPeriodLabel("en", { kind: "month" })).toBe("…");
    expect(formatPeriodLabel("en", { kind: "quarter", year: 2026 })).toBe("…");
    expect(formatPeriodLabel("en", { kind: "year" })).toBe("…");
  });

  it("formats an instant in Luxembourg time", () => {
    expect(formatDashboardInstant("en", "2026-12-15T23:30:00.000Z")).toEqual({ date: "16 December 2026", time: "00:30" });
    expect(formatDashboardInstant("fr", "2026-07-01T10:05:00.000Z")).toEqual({ date: "1 juillet 2026", time: "12:05" });
    expect(formatDashboardInstant("fr", undefined)).toBeNull();
    expect(formatDashboardInstant("fr", "nope")).toBeNull();
  });
});
