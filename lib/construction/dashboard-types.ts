/**
 * M08: the construction dashboard contract (client-safe, no mongoose). The API route, the repository, the SWR hook
 * and every dashboard component use these names (M08 §4). Money is INTEGER CENTS like every M07 amount (M08-D2);
 * HT = excl. VAT, TTC = incl. VAT. Percentages are raw values with 4 decimals (the UI shows 1 decimal).
 *
 * 💶 keys (DASHBOARD_MONEY_KEYS) are ABSENT from the response when the caller lacks projectFinancials:view: not null,
 * not 0 (M08 §4, 00-GROUND-RULES §4.1).
 */
import { PROJECT_STATUSES, type ProjectStatusValue } from "@/lib/projects/status";
import type { DashboardStepCount } from "@/lib/construction/step-breakdown";

export const DASHBOARD_STATUSES = PROJECT_STATUSES;
export type DashboardStatus = ProjectStatusValue;

/** Default status filter (M08-D3: "active" is the real status in_progress). */
export const DEFAULT_DASHBOARD_STATUSES: readonly DashboardStatus[] = ["planned", "in_progress", "on_hold"];
/** `status=all`: every status except cancelled (cancelled only when asked explicitly, M08 §4). */
export const ALL_DASHBOARD_STATUSES: readonly DashboardStatus[] = ["draft", "planned", "in_progress", "on_hold", "completed"];

export const DASHBOARD_SORTS = ["endDate", "progressPct", "contractualHT", "completedNotInvoicedHT", "name"] as const;
export type DashboardSort = (typeof DASHBOARD_SORTS)[number];
/** Sorting by money without projectFinancials:view → 403. */
export const DASHBOARD_MONEY_SORTS: readonly DashboardSort[] = ["contractualHT", "completedNotInvoicedHT"];

export const DASHBOARD_DEFAULTS = {
  upcomingDays: 30,
  behindThresholdPts: 10,
  /** Projects starting within this many days after asOf (or active) raise material shortages (K18). */
  materialHorizonDays: 14,
  limit: 20,
  maxLimit: 100,
  /** Above this many filtered projects the API answers 400 "narrow the filters" (B2). */
  maxProjects: 2000,
  monthlyPoints: 12,
} as const;

/**
 * Every money key (M08 §4 💶). The API strips them recursively as the last step (belt and braces) and the security
 * suite scans responses for them. `money` (kpis.money) and `monthly` (charts.monthly) are whole money sections.
 */
export const DASHBOARD_MONEY_KEYS = [
  "money",
  "monthly",
  "contractualHT",
  "completedHT",
  "invoicedHT",
  "invoicedTTC",
  "invoicedInPeriodHT",
  "paymentsReceivedTTC",
  "paymentsReceivedToDateTTC",
  "outstandingTTC",
  "closedOutstandingTTC",
  "completedNotInvoicedHT",
  "remainingToInvoiceOnContractHT",
  "marginIndicator",
] as const;
export type DashboardMoneyKey = (typeof DASHBOARD_MONEY_KEYS)[number];

export type ScheduleStatus = "on_track" | "behind" | "overdue";

/** Project tab keys the alerts deep-link to (M07: the billing tab is `billing`, not `invoicing`). */
export type DashboardTab = "progress" | "materials" | "billing";

export type DashboardMoneyKpis = {
  contractualHT: number;
  completedHT: number;
  invoicedHT: number;
  invoicedInPeriodHT: number;
  paymentsReceivedTTC: number;
  paymentsReceivedToDateTTC: number;
  outstandingTTC: number;
  /** Still owed on closed chantiers outside the filter: shown next to outstandingTTC, never added to it. */
  closedOutstandingTTC?: number;
  completedNotInvoicedHT: number;
  remainingToInvoiceOnContractHT: number;
  /** K17: Σ completedHT − Σ project costs ≤ asOf (M03 profitability). */
  marginIndicator?: number;
};

export type DashboardKpis = {
  projects: { activeCount: number; upcomingCount: number; delayedCount: number };
  team: { assignedEmployees: number; absentToday: number; available: number };
  money?: DashboardMoneyKpis;
};

export type DashboardProjectRow = {
  projectId: string;
  number: string;
  name: string;
  clientName: string | null;
  supervisor: { id: string; name: string } | null;
  status: DashboardStatus;
  /** Step of the trade's project path, when it has one. */
  workflowStep?: string | null;
  startDate: string | null; // "YYYY-MM-DD"
  endDate: string | null;
  progressPct: number;
  expectedPct: number | null;
  scheduleStatus: ScheduleStatus;
  teamCount: number;
  absentCount: number;
  alertsCount: number;
  href: string;
  contractualHT?: number;
  completedHT?: number;
  invoicedHT?: number;
  completedNotInvoicedHT?: number;
};

export type DashboardDelayAlert = {
  id: string; // "delay:<projectId>"
  kind: "overdue" | "behind";
  projectId: string;
  projectName: string;
  projectNumber: string;
  expectedPct: number | null;
  progressPct: number;
  gapPts: number | null;
  endDate: string | null;
  href: string; // /projects/<id>?tab=progress
};

export type DashboardMaterialAlert = {
  /** "shortage:<requirementId>" | "risk:<purchaseOrderId>:<lineId>" (one requirement can raise both). */
  id: string;
  kind: "shortage" | "delivery_risk";
  projectId: string;
  projectName: string;
  projectNumber: string;
  requirementId: string | null;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  materialName: string;
  unit: string | null;
  /** shortage: missing quantity; delivery_risk: quantity still to receive on the line. */
  quantity: number;
  neededBy: string | null; // "YYYY-MM-DD"
  expectedDate: string | null; // "YYYY-MM-DD"
  /** delivery_risk only: "late" (expected after neededBy) | "overdue" (expected before asOf, not received). */
  reason: "shortage" | "late" | "overdue";
  href: string; // /projects/<id>?tab=materials
};

export type DashboardMonthlyPoint = {
  key: string; // "YYYY-MM"
  label: string;
  completedHT: number;
  invoicedHT: number;
  paymentsTTC: number;
};

export type DashboardStatusCount = { status: DashboardStatus; count: number };

export const PROGRESS_BUCKETS = ["0-25", "25-50", "50-75", "75-100", "100"] as const;
export type ProgressBucket = (typeof PROGRESS_BUCKETS)[number];
export type DashboardProgressBucket = { bucket: ProgressBucket; count: number };

export type DashboardFiltersEcho = {
  period: { kind: "month" | "quarter" | "year" | "custom"; label: string; startDate: string; endDateExclusive: string };
  status: DashboardStatus[];
  supervisorId: string | null;
  clientId: string | null;
  search: string | null;
  upcomingDays: number;
  behindThresholdPts: number;
  page: number;
  limit: number;
  sort: DashboardSort;
  order: "asc" | "desc";
  /** M08-D13: `delayed` = the project table keeps behind / overdue rows only (KPIs, alerts, charts unchanged). */
  schedule: "delayed" | null;
};

export type ConstructionDashboardResponse = {
  success: true;
  asOf: string;
  filters: DashboardFiltersEcho;
  kpis: DashboardKpis;
  projects: { items: DashboardProjectRow[]; pagination: { page: number; limit: number; total: number; totalPages: number } };
  alerts: { delays: DashboardDelayAlert[]; materials: DashboardMaterialAlert[] };
  charts: {
    monthly?: DashboardMonthlyPoint[];
    statusBreakdown: DashboardStatusCount[];
    /** Test report v3 C3: per step of the chantier journey (absent without one). */
    stepBreakdown?: DashboardStepCount[];
    progressDistribution: DashboardProgressBucket[];
  };
  generatedAt: string;
  cached: boolean;
};

export function projectHref(projectId: string, tab?: DashboardTab): string {
  return tab ? `/projects/${projectId}?tab=${tab}` : `/projects/${projectId}`;
}
