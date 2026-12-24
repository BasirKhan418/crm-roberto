/**
 * M08/F3, F4, F6: pure, client-safe presentation helpers of the construction dashboard widgets (KPI tiles, alerts,
 * charts). They NEVER compute a money figure: every amount comes from the API (dashboard-calc.ts on the server);
 * these helpers only pick, order, format and describe what the server sent. Money is integer cents (M08-D2).
 */
import { dayDate, isDayString, zonedDay } from "@/lib/calendar/view";
import { formatCents, type UiLocale } from "@/lib/construction/billing-ui";
import {
  ALL_DASHBOARD_STATUSES,
  DASHBOARD_DEFAULTS,
  DASHBOARD_STATUSES,
  DEFAULT_DASHBOARD_STATUSES,
  PROGRESS_BUCKETS,
  type DashboardDelayAlert,
  type DashboardKpis,
  type DashboardMaterialAlert,
  type DashboardProgressBucket,
  type DashboardStatus,
  type DashboardStatusCount,
  type ProgressBucket,
} from "@/lib/construction/dashboard-types";

export type { UiLocale };

const DAY_MS = 86_400_000;

function intlLocale(locale: UiLocale): string {
  return locale === "fr" ? "fr-FR" : "en-GB";
}

// ── formatting ────────────────────────────────────────────────────────────────

/** "1 200 €" / "€1,200": tile money, whole euros (M08 F3). */
export function formatMoneyCompact(locale: UiLocale, cents: number): string {
  return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(
    safeNumber(cents) / 100
  );
}

/** "1 200,00 €": tooltips and titles (2 decimals). */
export function formatMoneyFull(locale: UiLocale, cents: number): string {
  return formatCents(locale, safeNumber(cents));
}

/** "12 k€" / "€12K": chart axis ticks. */
export function formatMoneyAxis(locale: UiLocale, cents: number): string {
  return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: "EUR", notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(
    safeNumber(cents) / 100
  );
}

export function formatCount(locale: UiLocale, value: number): string {
  return new Intl.NumberFormat(intlLocale(locale)).format(safeNumber(value));
}

/** "61.1 %" / "61,1 %": percentages shown with 1 decimal (the API keeps 4, M08 §4). */
export function formatPct(locale: UiLocale, value: number): string {
  return `${new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 1 }).format(safeNumber(value))} %`;
}

/** "08/01" (day/month, the date itself: days are "YYYY-MM-DD" at 00:00 UTC). */
export function formatShortDay(locale: UiLocale, day: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(dayDate(day));
}

/** "08/01/2027": the full date (titles of relative dates). */
export function formatLongDay(locale: UiLocale, day: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(dayDate(day));
}

/** Whole days from asOf's Luxembourg day to `day` (negative = in the past); null when either side is unusable. */
export function daysFromAsOf(asOf: string | null | undefined, day: string | null | undefined): number | null {
  if (!asOf || !day || !isDayString(day)) return null;
  const instant = new Date(asOf);
  if (Number.isNaN(instant.getTime())) return null;
  return Math.round((dayDate(day).getTime() - dayDate(zonedDay(instant)).getTime()) / DAY_MS);
}

/** "in 16 days" / "dans 16 jours" / "yesterday" / "aujourd’hui". */
export function formatRelativeDays(locale: UiLocale, days: number): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day");
}

function safeNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

// ── F3 KPI tiles ──────────────────────────────────────────────────────────────

export type KpiTileAction = "active" | "upcoming" | "delayed" | "team" | "notInvoiced" | "contract" | "completed" | "invoiced" | "payments" | "outstanding";
export type KpiTileVariant = "default" | "red-bold" | "orange-bold" | "green";

export type KpiFootnote = {
  /** API key of the footnote value (testid cd-kpi-<apiKey>). */
  apiKey: "remainingToInvoiceOnContractHT" | "invoicedInPeriodHT" | "paymentsReceivedToDateTTC" | "marginIndicator" | "closedOutstandingTTC";
  /** i18n key under construction.kpi. */
  labelKey: "remainingToInvoice" | "invoicedInPeriod" | "paymentsToDate" | "margin" | "closedOutstanding";
  cents: number;
};

export type KpiTileModel = {
  /** API key: testid cd-kpi-<apiKey> and the label key construction.kpi.<apiKey>. */
  apiKey: string;
  action: KpiTileAction;
  kind: "count" | "money";
  value: number;
  variant: KpiTileVariant;
  /** The most important money tile (M08 F3): gets visual emphasis. */
  emphasis: boolean;
  /** Completed / contract ratio 0…1 (the progress ring of the completed-work tile). */
  ring?: number;
  footnote?: KpiFootnote;
  /** Client report 17 Dec 2026 (R12): the chantiers the amount covers (i18n construction.kpi.scope.<key>). */
  scope?: ProjectScopeKey;
};

/**
 * Client report 17 Dec 2026 (R12): which chantiers the money tiles cover, from the status filter. « default » =
 * planned + in progress + on hold (the dashboard's default), « all » = every status but cancelled, else « custom ».
 */
export type ProjectScopeKey = "default" | "all" | "custom";

export function projectScopeKey(statuses: readonly DashboardStatus[] | null | undefined): ProjectScopeKey {
  const same = (a: readonly DashboardStatus[], b: readonly DashboardStatus[]) => a.length === b.length && b.every((status) => a.includes(status));
  if (!statuses || statuses.length === 0 || same(statuses, DEFAULT_DASHBOARD_STATUSES)) return "default";
  if (same(statuses, ALL_DASHBOARD_STATUSES)) return "all";
  return "custom";
}

export type KpiTileRows = { operational: KpiTileModel[]; money: KpiTileModel[] | null };

function tile(apiKey: string, action: KpiTileAction, kind: "count" | "money", value: number, variant: KpiTileVariant = "default"): KpiTileModel {
  return { apiKey, action, kind, value, variant, emphasis: false };
}

/** completedHT / contractualHT clamped to 0…1 (0 when the contract is 0). Presentation only. */
export function completedRatio(contractualHT: number, completedHT: number): number {
  if (!(contractualHT > 0)) return 0;
  return Math.min(1, Math.max(0, completedHT / contractualHT));
}

/**
 * The two tile rows. Row 1 (operational) always; row 2 (money) only when the API sent `kpis.money` — never "€0" or a
 * lock for a caller without projectFinancials (M08 §1, 00-GROUND-RULES §7).
 */
export function buildKpiTiles(kpis: DashboardKpis, statuses?: readonly DashboardStatus[] | null): KpiTileRows {
  const operational = [
    tile("activeCount", "active", "count", kpis.projects.activeCount),
    tile("upcomingCount", "upcoming", "count", kpis.projects.upcomingCount),
    tile("delayedCount", "delayed", "count", kpis.projects.delayedCount, kpis.projects.delayedCount > 0 ? "red-bold" : "default"),
    tile("assignedEmployees", "team", "count", kpis.team.assignedEmployees),
    tile("absentToday", "team", "count", kpis.team.absentToday),
    tile("available", "team", "count", kpis.team.available),
  ];
  const money = kpis.money;
  if (!money) return { operational, money: null };

  const contract = tile("contractualHT", "contract", "money", money.contractualHT);
  contract.footnote = { apiKey: "remainingToInvoiceOnContractHT", labelKey: "remainingToInvoice", cents: money.remainingToInvoiceOnContractHT };
  const completed = tile("completedHT", "completed", "money", money.completedHT);
  // Test report v3 I12: no ring (nor « 0 % du marché ») without a contract amount — an empty ring read as a loader.
  if (money.contractualHT > 0) completed.ring = completedRatio(money.contractualHT, money.completedHT);
  if (typeof money.marginIndicator === "number") {
    completed.footnote = { apiKey: "marginIndicator", labelKey: "margin", cents: money.marginIndicator };
  }
  const invoiced = tile("invoicedHT", "invoiced", "money", money.invoicedHT);
  invoiced.footnote = { apiKey: "invoicedInPeriodHT", labelKey: "invoicedInPeriod", cents: money.invoicedInPeriodHT };
  // Client report 17 Dec 2026 (R12): both tiles cover the same chantiers (the status filter); the subtitle says which.
  contract.scope = projectScopeKey(statuses);
  invoiced.scope = contract.scope;
  const payments = tile("paymentsReceivedTTC", "payments", "money", money.paymentsReceivedTTC);
  payments.footnote = { apiKey: "paymentsReceivedToDateTTC", labelKey: "paymentsToDate", cents: money.paymentsReceivedToDateTTC };
  const outstanding = tile("outstandingTTC", "outstanding", "money", money.outstandingTTC);
  if (money.closedOutstandingTTC) outstanding.footnote = { apiKey: "closedOutstandingTTC", labelKey: "closedOutstanding", cents: money.closedOutstandingTTC };
  const notInvoiced = tile(
    "completedNotInvoicedHT",
    "notInvoiced",
    "money",
    money.completedNotInvoicedHT,
    money.completedNotInvoicedHT > 0 ? "orange-bold" : "green"
  );
  notInvoiced.emphasis = true;
  return { operational, money: [contract, completed, invoiced, payments, outstanding, notInvoiced] };
}

// ── F4 alerts ─────────────────────────────────────────────────────────────────

/** Alerts shown before "Show all" on phones (M08 F4). */
export const ALERTS_COLLAPSED_LIMIT = 3;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Nulls last, then ascending "YYYY-MM-DD". */
function compareDay(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareText(a, b);
}

/** Overdue first (oldest deadline first), then behind schedule by gap (largest first); ties by project name. */
export function sortDelayAlerts(alerts: readonly DashboardDelayAlert[]): DashboardDelayAlert[] {
  return [...alerts].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "overdue" ? -1 : 1;
    const byKind = a.kind === "overdue" ? compareDay(a.endDate, b.endDate) : (b.gapPts ?? -Infinity) - (a.gapPts ?? -Infinity);
    return byKind || compareText(a.projectName, b.projectName) || compareText(a.id, b.id);
  });
}

/** By neededBy (soonest first, unknown last); a shortage before the delivery risk of the same day; then id. */
export function sortMaterialAlerts(alerts: readonly DashboardMaterialAlert[]): DashboardMaterialAlert[] {
  return [...alerts].sort((a, b) => {
    const kindRank = (alert: DashboardMaterialAlert) => (alert.kind === "shortage" ? 0 : 1);
    return compareDay(a.neededBy, b.neededBy) || kindRank(a) - kindRank(b) || compareText(a.id, b.id);
  });
}

/** Translation descriptor: key under construction.alerts, with already-formatted values. */
export type TextDescriptor = { key: string; vars: Record<string, string> };

/** "Expected 73.3 %, actual 61.1 %" / "Deadline 31/12 passed, 61.1 % done". */
export function delayReason(locale: UiLocale, alert: DashboardDelayAlert): TextDescriptor {
  const actual = formatPct(locale, alert.progressPct);
  if (alert.kind === "overdue") {
    return alert.endDate
      ? { key: "reason.overdue", vars: { date: formatShortDay(locale, alert.endDate), actual } }
      : { key: "reason.overdueNoDate", vars: { actual } };
  }
  return alert.expectedPct === null
    ? { key: "reason.behindNoPlan", vars: { actual } }
    : { key: "reason.behind", vars: { expected: formatPct(locale, alert.expectedPct), actual } };
}

/** "30 m²" (the unit when known). */
export function formatQuantity(locale: UiLocale, quantity: number, unit: string | null): string {
  const number = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(safeNumber(quantity));
  return unit ? `${number} ${unit}` : number;
}

/** "30 m² membrane missing, needed 08/01" / "30 m² membrane: delivery 12/01, needed 08/01" / "…: delivery 02/12 not received". */
export function materialReason(locale: UiLocale, alert: DashboardMaterialAlert): TextDescriptor {
  const base = { quantity: formatQuantity(locale, alert.quantity, alert.unit), material: alert.materialName };
  if (alert.reason === "shortage") {
    return alert.neededBy
      ? { key: "reason.shortage", vars: { ...base, neededBy: formatShortDay(locale, alert.neededBy) } }
      : { key: "reason.shortageNoDate", vars: base };
  }
  if (alert.reason === "late" && alert.expectedDate && alert.neededBy) {
    return { key: "reason.late", vars: { ...base, expectedDate: formatShortDay(locale, alert.expectedDate), neededBy: formatShortDay(locale, alert.neededBy) } };
  }
  return alert.expectedDate
    ? { key: "reason.notReceived", vars: { ...base, expectedDate: formatShortDay(locale, alert.expectedDate) } }
    : { key: "reason.notReceivedNoDate", vars: base };
}

export function isDelayAlert(alert: DashboardDelayAlert | DashboardMaterialAlert): alert is DashboardDelayAlert {
  return alert.kind === "overdue" || alert.kind === "behind";
}

/** The day an alert is dated by: the project deadline (delays) or the need date (materials). */
export function alertDay(alert: DashboardDelayAlert | DashboardMaterialAlert): string | null {
  return isDelayAlert(alert) ? alert.endDate : alert.neededBy;
}

/** "Deadline in 16 days" / "Needed yesterday": descriptor of the relative date, or null without asOf / date. */
export function alertWhen(locale: UiLocale, asOf: string | null | undefined, alert: DashboardDelayAlert | DashboardMaterialAlert): (TextDescriptor & { day: string }) | null {
  const day = alertDay(alert);
  const days = daysFromAsOf(asOf, day);
  if (day === null || days === null) return null;
  return { key: isDelayAlert(alert) ? "when.deadline" : "when.needed", vars: { when: formatRelativeDays(locale, days) }, day };
}

/**
 * Collapsing on phones: every alert is rendered (desktop shows all), the ones past the limit are flagged so the
 * component hides them below md until "Show all" is pressed.
 */
export function collapseAlerts<T>(items: readonly T[], expanded: boolean, limit: number = ALERTS_COLLAPSED_LIMIT): { items: Array<{ item: T; hiddenOnMobile: boolean }>; hasMore: boolean } {
  return {
    items: items.map((item, index) => ({ item, hiddenOnMobile: !expanded && index >= limit })),
    hasMore: items.length > limit,
  };
}

// ── F6 charts ─────────────────────────────────────────────────────────────────

/** Statuses with at least one project, in the workflow order (draft → cancelled). */
export function statusChartRows(breakdown: readonly DashboardStatusCount[]): Array<{ status: DashboardStatus; count: number }> {
  const counts = new Map<DashboardStatus, number>();
  for (const row of breakdown) counts.set(row.status, (counts.get(row.status) ?? 0) + safeNumber(row.count));
  return DASHBOARD_STATUSES.filter((status) => (counts.get(status) ?? 0) > 0).map((status) => ({ status, count: counts.get(status) as number }));
}

/** The five buckets in order, missing buckets at 0. */
export function progressChartRows(distribution: readonly DashboardProgressBucket[]): Array<{ bucket: ProgressBucket; count: number }> {
  const counts = new Map<ProgressBucket, number>(distribution.map((row) => [row.bucket, safeNumber(row.count)]));
  return PROGRESS_BUCKETS.map((bucket) => ({ bucket, count: counts.get(bucket) ?? 0 }));
}

/** "0–25 %" … "100 %". */
export function progressBucketLabel(bucket: ProgressBucket): string {
  return bucket === "100" ? "100 %" : `${bucket.replace("-", "–")} %`;
}

export function chartTotal(rows: ReadonlyArray<{ count: number }>): number {
  return rows.reduce((sum, row) => sum + row.count, 0);
}

/** Upcoming horizon shown in the tile label (the filter echo, default 30). */
export function upcomingDaysOf(value: number | null | undefined): number {
  return typeof value === "number" && value > 0 ? value : DASHBOARD_DEFAULTS.upcomingDays;
}
