/**
 * M08/B1: construction dashboard KPI maths (PURE, no DB, client-safe). Formulas: M08 §4 (K1–K21).
 *
 * Money never gets its own formulas here (00-GROUND-RULES §5 "Traps learned in M07"): every contract / completed /
 * invoiced / paid amount of a project is M07's computeProjectFinancials() (lib/construction/project-finance.ts) fed
 * with the project's inputs FILTERED BY DATE (≤ asOf). Flows (K11, K12, K20) are differences of two snapshots, so a
 * period total always equals snapshot(end) − snapshot(start) of the same engine.
 *
 * Units: integer cents (M07-D1, M08-D2); percentages raw with 4 decimals; days "YYYY-MM-DD" (Luxembourg calendar
 * days stored at 00:00 UTC, M05-D3).
 *
 * Mapping to M07 symbols (M08-D4): contractualHT = CT, completedHT = W, invoicedHT = max(0, I),
 * invoicedTTC = max(0, INV_TTC), paymentsToDateTTC = PAID, outstandingTTC = OUT,
 * completedNotInvoicedHT = max(0, W − invoicedHT) (K15 counts advances as invoiced, unlike M07's WNI),
 * remainingToInvoiceOnContractHT = max(0, CT − invoicedHT) (R floored, M07-D23).
 */
import {
  billableQuantityOf,
  computeProjectFinancials,
  isBillableItem,
  lineValue,
  type FinanceAmendment,
  type FinanceInvoice,
  type FinancePayment,
  type FinanceWorkItem,
} from "@/lib/construction/project-finance";
import type {
  DashboardDelayAlert,
  DashboardMaterialAlert,
  DashboardMoneyKpis,
  DashboardMonthlyPoint,
  DashboardProgressBucket,
  DashboardStatus,
  DashboardStatusCount,
  ProgressBucket,
  ScheduleStatus,
} from "@/lib/construction/dashboard-types";
import { DASHBOARD_STATUSES, PROGRESS_BUCKETS, projectHref } from "@/lib/construction/dashboard-types";
import { roundQty, roundToDecimals } from "@/lib/money";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Raw percentage / points with 4 decimals (M08 §4). */
export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000 || 0;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function dayIndex(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00.000Z`) / DAY_MS);
}

/** "YYYY-MM-DD" + n days. */
export function addDayString(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// ── K8 per work item ─────────────────────────────────────────────────────────

export type WorkItemProgressValue = { mode: "quantity" | "percent"; value: number } | null;

/**
 * K8 for one work item: the completed quantity (quantity mode = the cumulative value; percent mode = contract × pct,
 * pct clamped to 0–100) is capped at the contract quantity (M07-D8, the same billable rule as the M07 engine), and
 * completedHT = lineValue(unit price, quantity) (one rounding per line, M07-D1).
 */
export function computeWorkItemCompleted(input: {
  contractQuantity: number;
  unitPriceExclTax: number;
  progress: WorkItemProgressValue;
}): { completedQty: number; completedHT: number } {
  const contract = Math.max(0, Number.isFinite(input.contractQuantity) ? input.contractQuantity : 0);
  let quantity = 0;
  if (input.progress) {
    const value = Number.isFinite(input.progress.value) ? input.progress.value : 0;
    quantity = input.progress.mode === "percent" ? (contract * clamp(value, 0, 100)) / 100 : value;
  }
  const completedQty = roundQty(clamp(quantity, 0, contract));
  return { completedQty, completedHT: lineValue(input.unitPriceExclTax, completedQty) };
}

// ── Dated inputs of one project ──────────────────────────────────────────────

/** One point of a work item's progress history (ProgressEntry: recordedAt, cumulativeQuantity). */
export type ProgressPoint = { at: Date; cumulativeQuantity: number };

export type DashboardProjectInputs = {
  /** Billable fields of every work item; completedQuantity = the stored current value (used only without history). */
  workItems: readonly FinanceWorkItem[];
  /** Progress history per work item id (any order). An item without history keeps its stored completedQuantity. */
  progress: ReadonlyMap<string, readonly ProgressPoint[]>;
  /** Accepted amendments; acceptedAt = signing date (null = accepted before dates were recorded → always counted). */
  amendments: ReadonlyArray<FinanceAmendment & { acceptedAt: Date | null }>;
  /** Issued non-credit invoices linked to the project, with their `date`. */
  invoices: ReadonlyArray<FinanceInvoice & { date: Date }>;
  creditNotes: ReadonlyArray<FinanceInvoice & { date: Date }>;
  /** Payments of those invoices; paidAt = the payment date (the repository falls back to createdAt). */
  payments: ReadonlyArray<FinancePayment & { paidAt: Date }>;
  /**
   * Test report v3 I12: the project budget excl. VAT (cents). A chantier made by hand has no work item, so its contract
   * is its budget; with work items, the contract stays their value.
   */
  budgetHT?: number | null;
};

/** Cumulative quantity of the latest history point ≤ at (0 when every point is later); null without history. */
export function completedQuantityAt(history: readonly ProgressPoint[] | undefined, at: Date): number | null {
  if (!history || history.length === 0) return null;
  let best: ProgressPoint | null = null;
  for (const point of history) {
    if (point.at.getTime() > at.getTime()) continue;
    if (!best || point.at.getTime() >= best.at.getTime()) best = point;
  }
  return best ? best.cumulativeQuantity : 0;
}

/** Raw M07 symbols of a project as of `at` (everything dated after `at` is ignored). */
export type ProjectSnapshot = { CT: number; W: number; I: number; INV_TTC: number; PAID: number; OUT: number };

/**
 * M08-D22: snapshots are memoised per inputs object and instant (the as-of snapshot and the period-end snapshot of
 * the flows are usually the same instant). Pure: same inputs object + same instant → same numbers. Callers never
 * mutate inputs after building them (the repository builds one inputs object per project per request).
 */
const snapshotMemo = new WeakMap<DashboardProjectInputs, Map<number, ProjectSnapshot>>();

export function projectSnapshotAt(inputs: DashboardProjectInputs, at: Date): ProjectSnapshot {
  const t = at.getTime();
  let memo = snapshotMemo.get(inputs);
  if (!memo) {
    memo = new Map();
    snapshotMemo.set(inputs, memo);
  }
  const known = memo.get(t);
  if (known) return { ...known };
  const snapshot = computeSnapshotAt(inputs, at);
  memo.set(t, snapshot);
  return { ...snapshot };
}

function computeSnapshotAt(inputs: DashboardProjectInputs, at: Date): ProjectSnapshot {
  const t = at.getTime();
  const workItems = inputs.workItems.map((wi) => {
    const asOf = completedQuantityAt(inputs.progress.get(wi.id), at);
    return asOf === null ? wi : { ...wi, completedQuantity: asOf };
  });
  const invoices = inputs.invoices.filter((invoice) => invoice.date.getTime() <= t);
  const financials = computeProjectFinancials({
    workItems,
    amendments: inputs.amendments.filter((amendment) => amendment.acceptedAt === null || amendment.acceptedAt.getTime() <= t),
    invoices,
    creditNotes: inputs.creditNotes.filter((creditNote) => creditNote.date.getTime() <= t),
    payments: inputs.payments.filter((payment) => payment.paidAt.getTime() <= t),
  });
  return { CT: financials.CT, W: financials.W, I: financials.I, INV_TTC: financials.INV_TTC, PAID: financials.PAID, OUT: financials.OUT };
}

export type ProjectDashboardFinancials = {
  contractualHT: number;
  completedHT: number;
  progressPct: number;
  invoicedHT: number;
  invoicedTTC: number;
  paymentsToDateTTC: number;
  outstandingTTC: number;
  completedNotInvoicedHT: number;
  remainingToInvoiceOnContractHT: number;
};

/** K9: value-weighted progress W / CT × 100 (0 when the contract is 0), clamped 0–100, 4 decimals. */
export function progressPctOf(completedHT: number, contractualHT: number): number {
  if (!(contractualHT > 0)) return 0;
  return round4(clamp((completedHT / contractualHT) * 100, 0, 100));
}

/** M08 spec name computeProjectFinancials (renamed: M07 already exports that name, M08-D4). Snapshot KPIs of one project. */
export function computeProjectDashboardFinancials(inputs: DashboardProjectInputs, asOf: Date): ProjectDashboardFinancials {
  const s = projectSnapshotAt(inputs, asOf);
  const invoicedHT = Math.max(0, s.I);
  const contractualHT = contractOf(inputs, s.CT);
  return {
    contractualHT,
    completedHT: s.W,
    progressPct: progressPctOf(s.W, contractualHT),
    invoicedHT,
    invoicedTTC: Math.max(0, s.INV_TTC),
    paymentsToDateTTC: s.PAID,
    outstandingTTC: s.OUT,
    completedNotInvoicedHT: Math.max(0, s.W - invoicedHT),
    remainingToInvoiceOnContractHT: Math.max(0, contractualHT - invoicedHT),
  };
}

/**
 * The work items' contract value; the budget when the chantier has no work item at all (made by hand, I12). Client
 * report 24 Dec 2026 P1-06: a chantier made by hand whose only work items come from accepted amendments is its budget
 * plus those amendments, like its page and the list.
 */
export function contractOf(inputs: Pick<DashboardProjectInputs, "workItems" | "budgetHT">, workItemsCT: number): number {
  if (inputs.workItems.some((item) => item.source !== "amendment")) return workItemsCT;
  return typeof inputs.budgetHT === "number" && inputs.budgetHT > 0 ? inputs.budgetHT + workItemsCT : workItemsCT;
}

export type ProjectFlows = { completedHT: number; invoicedHT: number; paymentsTTC: number };

/**
 * Flows over [start, endExclusive): snapshot(end − 1 ms) − snapshot(start − 1 ms) of the same engine (K11, K12, K20).
 * An invoice / payment / progress point counts in the period its date falls in; a credit note counts negative.
 */
export function projectFlowsBetween(inputs: DashboardProjectInputs, start: Date, endExclusive: Date): ProjectFlows {
  const before = projectSnapshotAt(inputs, new Date(start.getTime() - 1));
  const after = projectSnapshotAt(inputs, new Date(endExclusive.getTime() - 1));
  return { completedHT: after.W - before.W, invoicedHT: after.I - before.I, paymentsTTC: after.PAID - before.PAID };
}

// ── K19 schedule ─────────────────────────────────────────────────────────────

export type ScheduleResult = { expectedPct: number | null; gapPts: number | null; overdue: boolean; behind: boolean; scheduleStatus: ScheduleStatus };

/**
 * K19. expectedPct = clamp((asOfDay − startDay) / (endDay − startDay), 0, 1) × 100 on calendar days (§5: 44 of 60
 * days → 73.3); start = end → 100 from that day on, else 0; null without both dates.
 * D1 overdue: endDay < asOfDay, progress < 100, status not completed / cancelled.
 * D2 behind: status in_progress and expectedPct − progressPct > threshold. Overdue wins in scheduleStatus.
 */
export function computeScheduleStatus(input: {
  status: DashboardStatus | string;
  startDate: string | null;
  endDate: string | null;
  progressPct: number;
  asOfDay: string;
  behindThresholdPts: number;
}): ScheduleResult {
  const { startDate, endDate, progressPct, asOfDay } = input;
  let expectedPct: number | null = null;
  if (startDate && endDate) {
    const span = dayIndex(endDate) - dayIndex(startDate);
    const elapsed = dayIndex(asOfDay) - dayIndex(startDate);
    expectedPct = span > 0 ? round4(clamp(elapsed / span, 0, 1) * 100) : elapsed >= 0 ? 100 : 0;
  }
  const gapPts = expectedPct === null ? null : round4(expectedPct - progressPct);
  const closed = input.status === "completed" || input.status === "cancelled";
  const overdue = !closed && endDate !== null && endDate < asOfDay && progressPct < 100;
  // Test report v3 I12: a chantier that has started (its start date is reached) is behind when its progress is below
  // the expected one by more than the threshold, or when nothing is done yet although it should be — whether its
  // status already says "in progress" or still "planned". On hold, completed and cancelled ones are never behind.
  const started = startDate !== null && startDate <= asOfDay;
  const running = input.status === "in_progress" || input.status === "planned";
  const behind = running && started && gapPts !== null && gapPts > 0 && (gapPts > input.behindThresholdPts || progressPct <= 0);
  return { expectedPct, gapPts, overdue, behind, scheduleStatus: overdue ? "overdue" : behind ? "behind" : "on_track" };
}

// ── K1 / K2 ──────────────────────────────────────────────────────────────────

/**
 * K1: status in_progress. Client report B6: one definition of « en cours » everywhere (this card, the « Activité »
 * card and the « En cours » step chip); a chantier moved to « En cours » counts even if its planned start is later.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept so every caller passes the same clock
export function isActiveAt(project: { status: string; startDate: string | null }, _asOfDay: string): boolean {
  return project.status === "in_progress";
}

/** K2: status planned and asOf < startDate ≤ asOf + upcomingDays (an in-progress chantier is already « en cours »). */
export function isUpcomingAt(project: { status: string; startDate: string | null }, asOfDay: string, upcomingDays: number): boolean {
  if (project.status !== "planned") return false;
  if (!project.startDate) return false;
  return project.startDate > asOfDay && project.startDate <= addDayString(asOfDay, upcomingDays);
}

// ── K4–K6 team ───────────────────────────────────────────────────────────────

export type TeamAssignment = { projectId: string; userId: string; startDate: string; endDate: string };
export type TeamAbsence = { userId: string; startDate: string; endDate: string };

/** Users assigned on asOfDay per project (assignment days are inclusive). */
export function assignedUsersByProject(assignments: readonly TeamAssignment[], asOfDay: string): Map<string, Set<string>> {
  const byProject = new Map<string, Set<string>>();
  for (const assignment of assignments) {
    if (assignment.startDate > asOfDay || assignment.endDate < asOfDay) continue;
    const users = byProject.get(assignment.projectId) ?? new Set<string>();
    users.add(assignment.userId);
    byProject.set(assignment.projectId, users);
  }
  return byProject;
}

/** K5 rule: an APPROVED absence covering asOfDay (half days included, M08-D7). Callers pass approved absences only. */
export function absentUsersOn(absences: readonly TeamAbsence[], asOfDay: string): Set<string> {
  const absent = new Set<string>();
  for (const absence of absences) {
    if (absence.startDate <= asOfDay && absence.endDate >= asOfDay) absent.add(absence.userId);
  }
  return absent;
}

/** K4–K6 over the filtered projects: distinct users, absent among them, available = assigned − absent. */
export function computeTeam(assignedByProject: ReadonlyMap<string, ReadonlySet<string>>, absent: ReadonlySet<string>) {
  const users = new Set<string>();
  for (const set of assignedByProject.values()) for (const userId of set) users.add(userId);
  let absentToday = 0;
  for (const userId of users) if (absent.has(userId)) absentToday += 1;
  return { assignedEmployees: users.size, absentToday, available: users.size - absentToday };
}

// ── K18 material alerts ──────────────────────────────────────────────────────

export type AlertProject = { id: string; name: string; number: string; status: string; startDate: string | null };

export type AlertRequirement = {
  id: string;
  projectId: string;
  materialName: string;
  unit: string | null;
  status: string;
  requiredQty: number;
  reservedQty: number;
  consumedQty: number;
  neededBy: string | null;
};

export type AlertPurchaseOrderLine = {
  purchaseOrderId: string;
  purchaseOrderNumber: string;
  lineId: string;
  projectId: string;
  requirementId: string | null;
  materialName: string;
  unit: string | null;
  quantity: number;
  receivedQty: number;
  expectedDate: string | null;
};

/** Requirement statuses that can no longer be short (M06-D8). */
const CLOSED_REQUIREMENT_STATUSES = new Set(["consumed", "cancelled"]);

/** K18 shortage quantity (M08 §4: required − reserved − consumed; an open order does not cancel it). */
export function shortageOf(requirement: Pick<AlertRequirement, "requiredQty" | "reservedQty" | "consumedQty">): number {
  return roundQty(Math.max(0, requirement.requiredQty - requirement.reservedQty - requirement.consumedQty));
}

/**
 * K18. Shortages on projects that are active at asOf or start within `horizonDays`; delivery risks on lines of OPEN
 * purchase orders (the caller passes approved / sent / partially_received only) not fully received whose expected
 * date is after the requirement's neededBy ("late") or before asOf ("overdue"). Sorted by neededBy (nulls last),
 * then shortages before delivery risks, then expected date, then id. No cost field ever.
 */
export function materialAlerts(input: {
  projects: ReadonlyMap<string, AlertProject>;
  requirements: readonly AlertRequirement[];
  lines: readonly AlertPurchaseOrderLine[];
  asOfDay: string;
  horizonDays: number;
}): DashboardMaterialAlert[] {
  const alerts: DashboardMaterialAlert[] = [];
  const horizon = addDayString(input.asOfDay, input.horizonDays);
  const requirementById = new Map(input.requirements.map((requirement) => [requirement.id, requirement]));
  for (const requirement of input.requirements) {
    const project = input.projects.get(requirement.projectId);
    if (!project || CLOSED_REQUIREMENT_STATUSES.has(requirement.status)) continue;
    const inScope = isActiveAt(project, input.asOfDay) || (project.startDate !== null && project.startDate <= horizon && project.status !== "completed");
    const missing = shortageOf(requirement);
    if (!inScope || missing <= 0) continue;
    alerts.push({
      id: `shortage:${requirement.id}`,
      kind: "shortage",
      projectId: project.id,
      projectName: project.name,
      projectNumber: project.number,
      requirementId: requirement.id,
      purchaseOrderId: null,
      purchaseOrderNumber: null,
      materialName: requirement.materialName,
      unit: requirement.unit,
      quantity: missing,
      neededBy: requirement.neededBy,
      expectedDate: null,
      reason: "shortage",
      href: projectHref(project.id, "materials"),
    });
  }
  for (const line of input.lines) {
    const project = input.projects.get(line.projectId);
    const pending = roundQty(line.quantity - line.receivedQty);
    if (!project || pending <= 0 || !line.expectedDate) continue;
    const requirement = line.requirementId ? requirementById.get(line.requirementId) : undefined;
    const neededBy = requirement?.neededBy ?? null;
    const reason = line.expectedDate < input.asOfDay ? "overdue" : neededBy !== null && line.expectedDate > neededBy ? "late" : null;
    if (!reason) continue;
    alerts.push({
      id: `risk:${line.purchaseOrderId}:${line.lineId}`,
      kind: "delivery_risk",
      projectId: project.id,
      projectName: project.name,
      projectNumber: project.number,
      requirementId: line.requirementId,
      purchaseOrderId: line.purchaseOrderId,
      purchaseOrderNumber: line.purchaseOrderNumber,
      materialName: line.materialName,
      unit: line.unit,
      quantity: pending,
      neededBy,
      expectedDate: line.expectedDate,
      reason,
      href: projectHref(project.id, "materials"),
    });
  }
  const key = (alert: DashboardMaterialAlert) => alert.neededBy ?? "9999-12-31";
  const kindRank = (alert: DashboardMaterialAlert) => (alert.kind === "shortage" ? 0 : 1);
  return alerts.sort(
    (a, b) =>
      key(a).localeCompare(key(b)) ||
      kindRank(a) - kindRank(b) ||
      (a.expectedDate ?? "").localeCompare(b.expectedDate ?? "") ||
      a.id.localeCompare(b.id)
  );
}

// ── K19 delay alerts ─────────────────────────────────────────────────────────

/** Overdue first (by end date), then behind schedule by gap (largest first), then id. */
export function sortDelayAlerts(alerts: DashboardDelayAlert[]): DashboardDelayAlert[] {
  return alerts.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "overdue" ? -1 : 1;
    if (a.kind === "overdue") return (a.endDate ?? "").localeCompare(b.endDate ?? "") || a.id.localeCompare(b.id);
    return (b.gapPts ?? 0) - (a.gapPts ?? 0) || a.id.localeCompare(b.id);
  });
}

export function delayAlertOf(
  project: { id: string; name: string; number: string; endDate: string | null },
  schedule: ScheduleResult,
  progressPct: number
): DashboardDelayAlert | null {
  if (!schedule.overdue && !schedule.behind) return null;
  return {
    id: `delay:${project.id}`,
    kind: schedule.overdue ? "overdue" : "behind",
    projectId: project.id,
    projectName: project.name,
    projectNumber: project.number,
    expectedPct: schedule.expectedPct,
    progressPct,
    gapPts: schedule.gapPts,
    endDate: project.endDate,
    href: projectHref(project.id, "progress"),
  };
}

// ── Aggregation ──────────────────────────────────────────────────────────────

export type ComputedProject = {
  id: string;
  status: DashboardStatus;
  active: boolean;
  upcoming: boolean;
  delayed: boolean;
  progressPct: number;
  financials: ProjectDashboardFinancials;
  flows: ProjectFlows; // over the selected period
};

/**
 * Totals of M08 §4 over the computed projects: per-project values are ALREADY floored (max(0, …) per project, K15 /
 * K16), then summed, so one project's over-invoicing never hides another's under-invoicing.
 */
export function aggregateDashboard(projects: readonly ComputedProject[]): {
  projects: { activeCount: number; upcomingCount: number; delayedCount: number };
  money: Omit<DashboardMoneyKpis, "marginIndicator">;
} {
  const money = {
    contractualHT: 0,
    completedHT: 0,
    invoicedHT: 0,
    invoicedInPeriodHT: 0,
    paymentsReceivedTTC: 0,
    paymentsReceivedToDateTTC: 0,
    outstandingTTC: 0,
    completedNotInvoicedHT: 0,
    remainingToInvoiceOnContractHT: 0,
  };
  let activeCount = 0;
  let upcomingCount = 0;
  let delayedCount = 0;
  for (const project of projects) {
    if (project.active) activeCount += 1;
    if (project.upcoming) upcomingCount += 1;
    if (project.delayed) delayedCount += 1;
    const f = project.financials;
    money.contractualHT += f.contractualHT;
    money.completedHT += f.completedHT;
    money.invoicedHT += f.invoicedHT;
    money.paymentsReceivedToDateTTC += f.paymentsToDateTTC;
    money.outstandingTTC += f.outstandingTTC;
    money.completedNotInvoicedHT += f.completedNotInvoicedHT;
    money.remainingToInvoiceOnContractHT += f.remainingToInvoiceOnContractHT;
    money.invoicedInPeriodHT += project.flows.invoicedHT;
    money.paymentsReceivedTTC += project.flows.paymentsTTC;
  }
  return { projects: { activeCount, upcomingCount, delayedCount }, money };
}

/** K21: count per status, in the canonical status order, statuses with 0 projects omitted. */
export function statusBreakdown(projects: ReadonlyArray<{ status: DashboardStatus }>): DashboardStatusCount[] {
  const counts = new Map<DashboardStatus, number>();
  for (const project of projects) counts.set(project.status, (counts.get(project.status) ?? 0) + 1);
  return DASHBOARD_STATUSES.filter((status) => counts.has(status)).map((status) => ({ status, count: counts.get(status)! }));
}

/** F6 progress distribution: [0,25) [25,50) [50,75) [75,100) and exactly 100; every bucket present. */
export function progressBucketOf(progressPct: number): ProgressBucket {
  if (progressPct >= 100) return "100";
  if (progressPct >= 75) return "75-100";
  if (progressPct >= 50) return "50-75";
  if (progressPct >= 25) return "25-50";
  return "0-25";
}

export function progressDistribution(projects: ReadonlyArray<{ progressPct: number }>): DashboardProgressBucket[] {
  const counts = new Map<ProgressBucket, number>(PROGRESS_BUCKETS.map((bucket) => [bucket, 0]));
  for (const project of projects) {
    const bucket = progressBucketOf(project.progressPct);
    counts.set(bucket, counts.get(bucket)! + 1);
  }
  return PROGRESS_BUCKETS.map((bucket) => ({ bucket, count: counts.get(bucket)! }));
}

export type MonthRange = { key: string; label: string; startDate: Date; endDateExclusive: Date };

/**
 * K20: per month (buildRollingMonthRanges), Σ over projects of the flows; the month containing asOf ends at asOf.
 */
export function monthlySeries(inputs: readonly DashboardProjectInputs[], months: readonly MonthRange[], asOf: Date): DashboardMonthlyPoint[] {
  const points: DashboardMonthlyPoint[] = months.map((month) => ({ key: month.key, label: month.label, completedHT: 0, invoicedHT: 0, paymentsTTC: 0 }));
  // Boundary instants (inclusive snapshots): just before each month starts, then each month's last instant (≤ asOf).
  const cap = asOf.getTime();
  const starts = months.map((month) => Math.min(month.startDate.getTime() - 1, cap));
  const ends = months.map((month) => Math.min(month.endDateExclusive.getTime() - 1, cap));
  for (const project of inputs) {
    const series = boundarySeries(project);
    months.forEach((_, index) => {
      if (ends[index] <= starts[index]) return;
      const before = series(starts[index]);
      const after = series(ends[index]);
      points[index].completedHT += after.W - before.W;
      points[index].invoicedHT += after.I - before.I;
      points[index].paymentsTTC += after.PAID - before.PAID;
    });
  }
  return points;
}

/**
 * W, I and PAID of one project at many instants, cheaply (perf, M08/T7): the money documents go through the M07
 * engine with no work item (I, PAID), and W is the engine's own W loop (isBillableItem → lineValue(price,
 * billableQuantityOf(item))) memoised per item and quantity, since a work item's quantity rarely changes between two
 * boundaries. Equal to projectSnapshotAt() at every instant (unit-tested on the golden data and random projects).
 */
function boundarySeries(project: DashboardProjectInputs): (t: number) => Pick<ProjectSnapshot, "W" | "I" | "PAID"> {
  const items = project.workItems.filter(isBillableItem);
  const lastValue = new Map<string, { quantity: number; value: number }>();
  const cache = new Map<number, Pick<ProjectSnapshot, "W" | "I" | "PAID">>();
  return (t: number) => {
    const hit = cache.get(t);
    if (hit) return hit;
    const at = new Date(t);
    let W = 0;
    for (const wi of items) {
      const asOfQuantity = completedQuantityAt(project.progress.get(wi.id), at);
      const quantity = billableQuantityOf(asOfQuantity === null ? wi : { ...wi, completedQuantity: asOfQuantity });
      const memo = lastValue.get(wi.id);
      if (memo && memo.quantity === quantity) {
        W += memo.value;
        continue;
      }
      const value = lineValue(wi.unitPriceExclTax, quantity);
      lastValue.set(wi.id, { quantity, value });
      W += value;
    }
    const money = computeProjectFinancials({
      workItems: [],
      amendments: [],
      invoices: project.invoices.filter((invoice) => invoice.date.getTime() <= t),
      creditNotes: project.creditNotes.filter((creditNote) => creditNote.date.getTime() <= t),
      payments: project.payments.filter((payment) => payment.paidAt.getTime() <= t),
    });
    const snapshot = { W, I: money.I, PAID: money.PAID };
    cache.set(t, snapshot);
    return snapshot;
  };
}

/** Re-export for callers that format percentages (1 decimal for display, M08 §4). */
export function displayPct(value: number): number {
  return roundToDecimals(value, 1);
}
