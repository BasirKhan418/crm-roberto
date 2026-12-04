/**
 * M08/F1–F2: pure, client-safe helpers of the /construction page: page URL ↔ filters ↔ API query. The filters live
 * in the page URL (shareable, survive a reload); the API query is derived from them. Nothing here computes money.
 *
 * Page URL keys: period/year/month/quarter/startDate/endDate (lib/financial-periods.ts), status (comma list or "all"),
 * supervisorId, clientId, search, sort, order, page, delayed=1, and pass-through keys forwarded unchanged to the API
 * (asOf: test servers only, M08-D12; upcomingDays; behindThresholdPts). Defaults are omitted from the URL.
 */
import { buildFinancialPeriodSearchParams, parseFinancialPeriodSearchParams, type FinancialPeriodSelection } from "@/lib/financial-periods";
import {
  ALL_DASHBOARD_STATUSES,
  DASHBOARD_DEFAULTS,
  DASHBOARD_MONEY_SORTS,
  DASHBOARD_SORTS,
  DASHBOARD_STATUSES,
  DEFAULT_DASHBOARD_STATUSES,
  type DashboardFiltersEcho,
  type DashboardProjectRow,
  type DashboardSort,
  type DashboardStatus,
} from "@/lib/construction/dashboard-types";

type SearchParamsReader = { get(name: string): string | null };

export type DashboardOrder = "asc" | "desc";

export type DashboardPageFilters = {
  /** null = no period in the URL: the API uses its default (the month of asOf, M08-D5). */
  period: FinancialPeriodSelection | null;
  status: DashboardStatus[];
  supervisorId: string | null;
  clientId: string | null;
  search: string | null;
  sort: DashboardSort | null;
  order: DashboardOrder | null;
  page: number;
  /** Quick toggle "Delayed": client-side filter on scheduleStatus (M08 F2). */
  delayed: boolean;
  /** Forwarded unchanged to the API (never edited by the page). */
  passThrough: { asOf: string | null; upcomingDays: string | null; behindThresholdPts: string | null };
};

export const PERIOD_URL_KEYS = ["period", "year", "month", "quarter", "startDate", "endDate"] as const;
const PASS_THROUGH_KEYS = ["asOf", "upcomingDays", "behindThresholdPts"] as const;
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const SEARCH_MAX = 100;

export const DEFAULT_PAGE_FILTERS: DashboardPageFilters = {
  period: null,
  status: [...DEFAULT_DASHBOARD_STATUSES],
  supervisorId: null,
  clientId: null,
  search: null,
  sort: null,
  order: null,
  page: 1,
  delayed: false,
  passThrough: { asOf: null, upcomingDays: null, behindThresholdPts: null },
};

function sortStatuses(statuses: Iterable<DashboardStatus>): DashboardStatus[] {
  const set = new Set(statuses);
  return DASHBOARD_STATUSES.filter((status) => set.has(status));
}

function sameStatuses(a: readonly DashboardStatus[], b: readonly DashboardStatus[]): boolean {
  const left = sortStatuses(a);
  const right = sortStatuses(b);
  return left.length === right.length && left.every((status, index) => status === right[index]);
}

export function isDefaultStatuses(statuses: readonly DashboardStatus[]): boolean {
  return sameStatuses(statuses, DEFAULT_DASHBOARD_STATUSES);
}

/** "all" | "planned,in_progress" → statuses (unknown values dropped; nothing valid → the default). */
export function parseStatusParam(value: string | null): DashboardStatus[] {
  if (!value) return [...DEFAULT_DASHBOARD_STATUSES];
  if (value === "all") return [...ALL_DASHBOARD_STATUSES];
  const known = value.split(",").map((part) => part.trim()).filter((part): part is DashboardStatus => (DASHBOARD_STATUSES as readonly string[]).includes(part));
  return known.length > 0 ? sortStatuses(known) : [...DEFAULT_DASHBOARD_STATUSES];
}

/** Statuses → URL / API value: null for the default, "all" for every status except cancelled, else a comma list. */
export function formatStatusParam(statuses: readonly DashboardStatus[]): string | null {
  if (statuses.length === 0 || isDefaultStatuses(statuses)) return null;
  if (sameStatuses(statuses, ALL_DASHBOARD_STATUSES)) return "all";
  return sortStatuses(statuses).join(",");
}

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/** Page URL → filters. Invalid values fall back to the defaults (the API never sees a malformed id or sort). */
export function parseDashboardPageParams(params: SearchParamsReader): DashboardPageFilters {
  const sortValue = params.get("sort");
  const sort = sortValue && (DASHBOARD_SORTS as readonly string[]).includes(sortValue) ? (sortValue as DashboardSort) : null;
  const orderValue = params.get("order");
  const supervisorId = params.get("supervisorId");
  const clientId = params.get("clientId");
  const search = (params.get("search") ?? "").trim().slice(0, SEARCH_MAX);
  return {
    period: params.get("period") ? parseFinancialPeriodSearchParams(params) : null,
    status: parseStatusParam(params.get("status")),
    supervisorId: supervisorId && OBJECT_ID.test(supervisorId) ? supervisorId : null,
    clientId: clientId && OBJECT_ID.test(clientId) ? clientId : null,
    search: search || null,
    sort,
    order: sort && (orderValue === "asc" || orderValue === "desc") ? orderValue : null,
    page: parsePage(params.get("page")),
    delayed: params.get("delayed") === "1",
    passThrough: {
      asOf: params.get("asOf") || null,
      upcomingDays: params.get("upcomingDays") || null,
      behindThresholdPts: params.get("behindThresholdPts") || null,
    },
  };
}

function setPassThrough(search: URLSearchParams, filters: DashboardPageFilters) {
  for (const key of PASS_THROUGH_KEYS) {
    const value = filters.passThrough[key];
    if (value) search.set(key, value);
  }
}

function setCommon(search: URLSearchParams, filters: DashboardPageFilters) {
  if (filters.period) {
    for (const [key, value] of buildFinancialPeriodSearchParams(filters.period)) search.set(key, value);
  }
  const status = formatStatusParam(filters.status);
  if (status) search.set("status", status);
  if (filters.supervisorId) search.set("supervisorId", filters.supervisorId);
  if (filters.clientId) search.set("clientId", filters.clientId);
  if (filters.search) search.set("search", filters.search);
  if (filters.sort) {
    search.set("sort", filters.sort);
    if (filters.order) search.set("order", filters.order);
  }
}

/** Filters → the page URL query (defaults omitted; asOf and the other pass-through keys kept). */
export function buildDashboardPageParams(filters: DashboardPageFilters): URLSearchParams {
  const search = new URLSearchParams();
  setCommon(search, filters);
  if (filters.page > 1) search.set("page", String(filters.page));
  if (filters.delayed) search.set("delayed", "1");
  setPassThrough(search, filters);
  return search;
}

/**
 * Filters → the API query. In "Delayed" mode the page asks for the largest page (limit 100, page 1) and filters and
 * paginates the rows itself (scheduleStatus is not an API filter).
 */
export function buildDashboardApiParams(filters: DashboardPageFilters): URLSearchParams {
  const search = new URLSearchParams();
  setCommon(search, filters);
  if (filters.delayed) {
    search.set("limit", String(DASHBOARD_DEFAULTS.maxLimit));
  } else if (filters.page > 1) {
    search.set("page", String(filters.page));
  }
  setPassThrough(search, filters);
  return search;
}

/** A filter change always goes back to page 1; pass-through keys (asOf) are kept. */
export function withFilters(current: DashboardPageFilters, patch: Partial<Omit<DashboardPageFilters, "passThrough">>): DashboardPageFilters {
  return { ...current, page: 1, ...patch, passThrough: current.passThrough };
}

/** Reset: every user filter back to its default, pass-through keys kept. */
export function resetFilters(current: DashboardPageFilters): DashboardPageFilters {
  return { ...DEFAULT_PAGE_FILTERS, status: [...DEFAULT_DASHBOARD_STATUSES], passThrough: current.passThrough };
}

/** Number of user filters that differ from the defaults (the mobile "Filters (n)" chip). */
export function countActiveFilters(filters: DashboardPageFilters): number {
  return (
    (filters.period ? 1 : 0) +
    (isDefaultStatuses(filters.status) ? 0 : 1) +
    (filters.supervisorId ? 1 : 0) +
    (filters.clientId ? 1 : 0) +
    (filters.search ? 1 : 0) +
    (filters.delayed ? 1 : 0)
  );
}

export type QuickToggle = "active" | "upcoming" | "delayed";

/** Quick toggles: Active = status in_progress only, Upcoming = planned only (M08-D3), Delayed = scheduleStatus. */
export function isQuickToggleOn(filters: DashboardPageFilters, toggle: QuickToggle): boolean {
  if (toggle === "delayed") return filters.delayed;
  return sameStatuses(filters.status, [toggle === "active" ? "in_progress" : "planned"]);
}

export function applyQuickToggle(filters: DashboardPageFilters, toggle: QuickToggle): DashboardPageFilters {
  if (toggle === "delayed") return withFilters(filters, { delayed: !filters.delayed });
  const status: DashboardStatus = toggle === "active" ? "in_progress" : "planned";
  return withFilters(filters, { status: isQuickToggleOn(filters, toggle) ? [...DEFAULT_DASHBOARD_STATUSES] : [status] });
}

export type ActiveKpiAction = QuickToggle | "notInvoiced" | "contract";

/** The KPI tile currently applied (rendered aria-pressed): Delayed first, then Active / Upcoming, then a money sort. */
export function activeKpiAction(filters: DashboardPageFilters): ActiveKpiAction | null {
  if (filters.delayed) return "delayed";
  if (isQuickToggleOn(filters, "active")) return "active";
  if (isQuickToggleOn(filters, "upcoming")) return "upcoming";
  if (filters.sort === "completedNotInvoicedHT") return "notInvoiced";
  if (filters.sort === "contractualHT") return "contract";
  return null;
}

/** Sort header click: a new column starts at its natural order (names A→Z, dates soonest, numbers biggest first). */
export function nextSort(filters: DashboardPageFilters, sort: DashboardSort, echoed?: { sort: DashboardSort; order: DashboardOrder }): DashboardPageFilters {
  const currentSort = filters.sort ?? echoed?.sort ?? null;
  const currentOrder = filters.order ?? echoed?.order ?? null;
  if (currentSort === sort) return withFilters(filters, { sort, order: currentOrder === "asc" ? "desc" : "asc" });
  return withFilters(filters, { sort, order: sort === "name" || sort === "endDate" ? "asc" : "desc" });
}

/** Money sorts are offered only with financials (the API answers 403 otherwise). */
export function sortsFor(canViewMoney: boolean): DashboardSort[] {
  return DASHBOARD_SORTS.filter((sort) => canViewMoney || !DASHBOARD_MONEY_SORTS.includes(sort));
}

/** The period the selector shows: the URL's, else the one the API echoed, else the default month of `now`. */
export function displayedPeriod(filters: DashboardPageFilters, echo: DashboardFiltersEcho["period"] | undefined, now: Date): FinancialPeriodSelection {
  if (filters.period) return filters.period;
  if (echo?.startDate) {
    const start = new Date(echo.startDate);
    if (Number.isFinite(start.getTime())) {
      const year = start.getUTCFullYear();
      if (echo.kind === "year") return { kind: "year", year };
      if (echo.kind === "quarter") return { kind: "quarter", year, quarter: Math.floor(start.getUTCMonth() / 3) + 1 };
      if (echo.kind === "month") return { kind: "month", year, month: start.getUTCMonth() + 1 };
      const endExclusive = new Date(echo.endDateExclusive);
      if (Number.isFinite(endExclusive.getTime())) {
        return { kind: "custom", startDate: start.toISOString().slice(0, 10), endDate: new Date(endExclusive.getTime() - 86_400_000).toISOString().slice(0, 10) };
      }
    }
  }
  return { kind: "month", year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
}

export type ProjectsView = {
  items: DashboardProjectRow[];
  page: number;
  totalPages: number;
  total: number;
};

/**
 * Rows the table shows. Normal mode: the API page as is. Delayed mode: behind / overdue rows of the (limit 100)
 * response, paginated here by DASHBOARD_DEFAULTS.limit.
 */
export function projectsView(
  projects: { items: DashboardProjectRow[]; pagination: { page: number; total: number; totalPages: number } },
  filters: Pick<DashboardPageFilters, "delayed" | "page">
): ProjectsView {
  if (!filters.delayed) {
    return { items: projects.items, page: projects.pagination.page, totalPages: projects.pagination.totalPages, total: projects.pagination.total };
  }
  const delayed = projects.items.filter((row) => row.scheduleStatus !== "on_track");
  const limit = DASHBOARD_DEFAULTS.limit;
  const totalPages = Math.ceil(delayed.length / limit);
  const page = Math.min(Math.max(1, filters.page), Math.max(1, totalPages));
  return { items: delayed.slice((page - 1) * limit, page * limit), page, totalPages, total: delayed.length };
}

/** True when the API row carries money (the server strips the keys without projectFinancials:view). */
export function rowsCarryMoney(rows: readonly DashboardProjectRow[]): boolean {
  return rows.some((row) => typeof row.contractualHT === "number");
}

/** Progress bar geometry: widths clamped to 0–100 (an over-completed project never overflows its bar). */
export function progressBar(progressPct: number, expectedPct: number | null): { fill: number; marker: number | null } {
  const clamp = (value: number) => Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  return { fill: clamp(progressPct), marker: expectedPct === null ? null : clamp(expectedPct) };
}

/** Display a raw percentage with at most 1 decimal (M08 §4: the API keeps 4 decimals). */
export function roundPct(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 10) / 10;
}

const intlLocale = (locale: "en" | "fr") => (locale === "fr" ? "fr-FR" : "en-GB");

/** "YYYY-MM-DD" (a Luxembourg day stored at 00:00 UTC) → "15/12/2026"; null / invalid → null. */
export function formatDashboardDay(locale: "en" | "fr", day: string | null): string | null {
  if (!day) return null;
  const date = new Date(day.length === 10 ? `${day}T00:00:00.000Z` : day);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(date);
}

/** The period chip: "December 2026" / "décembre 2026", "Q4 2026", "2026", "01/01/2026 → 31/01/2026". */
export function formatPeriodLabel(locale: "en" | "fr", period: FinancialPeriodSelection): string {
  if (period.kind === "month" && period.year && period.month) {
    return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(period.year, period.month - 1, 1)));
  }
  if (period.kind === "quarter" && period.year && period.quarter) return `Q${period.quarter} ${period.year}`;
  if (period.kind === "year" && period.year) return String(period.year);
  if (period.kind === "custom") {
    return `${formatDashboardDay(locale, period.startDate ?? null) ?? "…"} → ${formatDashboardDay(locale, period.endDate ?? null) ?? "…"}`;
  }
  return "…";
}

/** An ISO instant shown in Luxembourg time: "15 December 2026" / "15 décembre 2026" and "14:05". */
export function formatDashboardInstant(locale: "en" | "fr", iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return {
    date: new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Luxembourg" }).format(date),
    time: new Intl.DateTimeFormat(intlLocale(locale), { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Luxembourg" }).format(date),
  };
}
