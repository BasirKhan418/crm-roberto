/**
 * M08/B2: data of GET /api/construction/dashboard (server-only).
 *
 * A CONSTANT number of queries whatever the number of projects (13 with money, 9 without; measured in
 * tests/integration/construction/m08-dashboard-repo.test.ts), each starting with { companyId } and batched with $in
 * (no per-project query):
 *   0 the project WorkflowDefinition (steps of the chart, test report v3 C3)
 *   1 Project aggregate ($match first, $lookup client + supervisor names)   · 2 WorkItem         · 3 ProgressEntry aggregate
 *   4 accepted Amendments · 5 ProjectAssignments on asOf · 6 approved AbsenceRequests on asOf
 *   7 MaterialRequirement aggregate ($lookup material) · 8 open PurchaseOrder aggregate ($lookup materials)
 *   money only: 9 project Invoices · 10 credit notes of those invoices · 11 their Payments · 12 K17 costs
 *   (TimeEntry ⋃ Expense ⋃ StockMovement in ONE aggregate, $unionWith).
 *
 * Every money number comes from lib/construction/dashboard-calc.ts (the M07 engine fed with inputs filtered by date);
 * nothing here re-implements a contract / completed / invoiced / paid formula. The invoice, credit-note and payment
 * filters are the Billing tab's (db/repository/project-billing.ts loadProjectFinanceInputs) so both agree for an asOf
 * of now. Without projectFinancials:view no invoice / payment / cost is queried and every DASHBOARD_MONEY_KEYS key is
 * stripped recursively as the very last step (belt and braces).
 *
 * Progress history (K8, K20): ONE aggregation returns, per work item, the latest ProgressEntry ≤ each "boundary"
 * instant the calculator evaluates (asOf; with money also the period and the 12 month boundaries): entries are
 * bucketed by the boundary interval they fall in and only the latest of each bucket is returned, so the calculator's
 * "latest ≤ t" gives the exact same answer as with the full history, with at most ~27 points per work item.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Material from "@/db/models/Material";
import Payment from "@/db/models/Payment";
import ProgressEntry from "@/db/models/ProgressEntry";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import { labourCostCentsExpression } from "@/db/repository/profitability";
import { fallbackCostRateStages } from "@/db/repository/time-entry-rate";
import { getActiveWorkflow } from "@/db/repository/workflow";
import { businessToday, dayDate } from "@/lib/calendar/view";
import {
  absentUsersOn,
  assignedUsersByProject,
  computeProjectDashboardFinancials,
  computeScheduleStatus,
  computeTeam,
  delayAlertOf,
  isActiveAt,
  isUpcomingAt,
  materialAlerts,
  monthlySeries,
  progressDistribution,
  projectFlowsBetween,
  sortDelayAlerts,
  statusBreakdown,
  aggregateDashboard,
  type AlertProject,
  type AlertPurchaseOrderLine,
  type AlertRequirement,
  type ComputedProject,
  type DashboardProjectInputs,
  type ProgressPoint,
  type ProjectDashboardFinancials,
  type ProjectFlows,
} from "@/lib/construction/dashboard-calc";
import {
  DASHBOARD_DEFAULTS,
  DASHBOARD_MONEY_KEYS,
  projectHref,
  type ConstructionDashboardResponse,
  type DashboardDelayAlert,
  type DashboardProjectRow,
  type DashboardStatus,
} from "@/lib/construction/dashboard-types";
import type { FinanceInvoice, FinanceWorkItem } from "@/lib/construction/project-finance";
import { stepBreakdown } from "@/lib/construction/step-breakdown";
import { escapeRegex } from "@/lib/custom-fields/values";
import type { WorkflowStepLike } from "@/lib/workflows/constants";
import { buildRollingMonthRanges, getDefaultFinancialPeriodSelection, resolveFinancialPeriod, type FinancialPeriodRange } from "@/lib/financial-periods";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectMaterialCosts } from "@/db/repository/project-material-flow";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { ConstructionDashboardQuery } from "@/validators/construction-dashboard.schema";

type ObjectIdT = mongoose.Types.ObjectId;
const oid = (value: string | ObjectIdT) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));

/** A dashboard request the route turns into JSON (status + i18n key). */
export class DashboardError extends Error {
  readonly status: 400 | 403;
  readonly messageKey: string;
  constructor(status: 400 | 403, messageKey: string) {
    super(messageKey);
    this.name = "DashboardError";
    this.status = status;
    this.messageKey = messageKey;
  }
}

export function isDashboardError(error: unknown): error is DashboardError {
  return error instanceof DashboardError;
}

/** Purchase-order statuses whose lines can still be delivered (M08-D8). */
export const OPEN_PURCHASE_ORDER_STATUSES = ["approved", "sent", "partially_received"] as const;
const CLOSED_REQUIREMENT_STATUSES = ["consumed", "cancelled"];

// ── Clock and period (M08-D5) ────────────────────────────────────────────────

export type DashboardClock = { asOf: Date; asOfDay: string; period: FinancialPeriodRange; flowEndExclusive: Date };

/**
 * asOf = the test override, else min(now, last instant of the selected period). The default period is the month of
 * the override (or of now). Flows cover [period start, min(period end, asOf + 1 ms)).
 */
export function resolveDashboardClock(query: Pick<ConstructionDashboardQuery, "period" | "asOf">, now: Date = new Date()): DashboardClock {
  const base = query.asOf ?? now;
  const period = resolveFinancialPeriod(query.period ?? getDefaultFinancialPeriodSelection(base), base);
  const asOf = query.asOf ?? new Date(Math.min(now.getTime(), period.endDateExclusive.getTime() - 1));
  const flowEndExclusive = new Date(Math.min(period.endDateExclusive.getTime(), asOf.getTime() + 1));
  return { asOf, asOfDay: businessToday(asOf), period, flowEndExclusive };
}

// ── Money stripping ──────────────────────────────────────────────────────────

const MONEY_KEY_SET = new Set<string>(DASHBOARD_MONEY_KEYS);

/** Removes every DASHBOARD_MONEY_KEYS key at any depth (returns a new value; the input is not mutated). */
export function stripDashboardMoney<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripDashboardMoney(item)) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (MONEY_KEY_SET.has(key)) continue;
      out[key] = stripDashboardMoney(child);
    }
    return out as T;
  }
  return value;
}

// ── Queries ──────────────────────────────────────────────────────────────────

type ProjectRow = {
  _id: ObjectIdT;
  number: string;
  name: string;
  status: DashboardStatus;
  workflowStep?: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
  supervisorId?: ObjectIdT | null;
  teamUserIds?: ObjectIdT[];
  clientName?: string | null;
  supervisorName?: string | null;
  /** Budget excl. VAT in euros (Project.budget.amountExclTax), the contract of a chantier made without a quote. */
  budgetExclTax?: number | null;
};

/** The Project $match (first stage): companyId first, filters of M08 §4, field-staff restriction (M08-D9). */
export function dashboardProjectMatch(params: {
  companyId: ObjectIdT;
  query: Pick<ConstructionDashboardQuery, "status" | "supervisorId" | "clientId" | "search">;
  projectIds: ObjectIdT[] | null;
}): Record<string, unknown> {
  const match: Record<string, unknown> = { companyId: params.companyId, deletedAt: null, status: { $in: params.query.status } };
  if (params.projectIds) match._id = { $in: params.projectIds };
  if (params.query.supervisorId) match.supervisorId = oid(params.query.supervisorId);
  if (params.query.clientId) match.clientId = oid(params.query.clientId);
  if (params.query.search) {
    const pattern = new RegExp(escapeRegex(params.query.search), "i");
    match.$or = [{ name: pattern }, { number: pattern }];
  }
  return match;
}

/**
 * Client report B6: closed chantiers (matching the other filters) that still have an invoice not fully paid. One
 * aggregate (a fixed +1 query, whatever the number of projects).
 */
async function loadCollectionOnlyProjects(tenant: TenantScope, match: Record<string, unknown>): Promise<ProjectRow[]> {
  return Project.aggregate<ProjectRow>([
    { $match: match },
    { $limit: DASHBOARD_DEFAULTS.maxProjects },
    {
      $lookup: {
        from: Invoice.collection.name,
        let: { projectId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$projectId", "$$projectId"] } } },
          { $match: scopedFilter(tenant, "userId", { status: { $in: ["unpaid", "partial_paid", "overdue"] }, invoiceKind: { $ne: "credit_note" } }) },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: "openInvoices",
      },
    },
    { $match: { "openInvoices.0": { $exists: true } } },
    {
      $project: {
        _id: 1,
        number: 1,
        name: 1,
        status: 1,
        workflowStep: 1,
        startDate: 1,
        endDate: 1,
        supervisorId: 1,
        budgetExclTax: { $ifNull: ["$budget.amountExclTax", null] },
      },
    },
  ]);
}

async function loadProjects(companyId: ObjectIdT, tenant: TenantScope, match: Record<string, unknown>): Promise<ProjectRow[]> {
  const clientScope = scopedFilter(tenant, "user", {});
  return Project.aggregate<ProjectRow>([
    { $match: match },
    { $limit: DASHBOARD_DEFAULTS.maxProjects + 1 },
    { $project: { _id: 1, number: 1, name: 1, status: 1, workflowStep: 1, clientId: 1, startDate: 1, endDate: 1, supervisorId: 1, teamUserIds: 1, budget: 1 } },
    {
      $lookup: {
        from: Client.collection.name,
        let: { clientId: "$clientId" },
        pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$clientId"] } } }, { $match: clientScope }, { $project: { _id: 0, companyName: 1, fullName: 1 } }],
        as: "client",
      },
    },
    {
      $lookup: {
        from: User.collection.name,
        let: { supervisorId: "$supervisorId" },
        pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$supervisorId"] } } }, { $match: { companyId } }, { $project: { _id: 0, name: 1 } }],
        as: "supervisor",
      },
    },
    {
      $project: {
        _id: 1,
        number: 1,
        name: 1,
        status: 1,
        workflowStep: 1,
        startDate: 1,
        endDate: 1,
        supervisorId: 1,
        teamUserIds: 1,
        budgetExclTax: { $ifNull: ["$budget.amountExclTax", null] },
        clientName: { $let: { vars: { c: { $first: "$client" } }, in: { $ifNull: [{ $cond: [{ $gt: [{ $strLenCP: { $ifNull: ["$$c.companyName", ""] } }, 0] }, "$$c.companyName", "$$c.fullName"] }, null] } } },
        supervisorName: { $ifNull: [{ $first: "$supervisor.name" }, null] },
      },
    },
  ]);
}

type WorkItemRow = {
  _id: ObjectIdT;
  projectId: ObjectIdT;
  kind?: string | null;
  status?: string | null;
  source?: string | null;
  contractQuantity?: number | null;
  originalContractQuantity?: number | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  completedQuantity?: number | null;
  invoicedQuantity?: number | null;
};

const WORK_ITEM_FIELDS = "_id projectId kind status source contractQuantity originalContractQuantity unitPriceExcludingTax vatRate completedQuantity invoicedQuantity";

function toFinanceWorkItem(row: WorkItemRow): FinanceWorkItem {
  return {
    id: String(row._id),
    kind: row.kind ?? "item",
    status: row.status ?? null,
    source: row.source ?? "quote",
    contractQuantity: Number(row.contractQuantity ?? 0),
    originalContractQuantity: row.originalContractQuantity ?? null,
    unitPriceExclTax: Number(row.unitPriceExcludingTax ?? 0),
    vatRate: Number(row.vatRate ?? 0),
    completedQuantity: Number(row.completedQuantity ?? 0),
    invoicedQuantity: Number(row.invoicedQuantity ?? 0),
  };
}

/** Instants the calculator evaluates (snapshot asOf; with money: the period flows and the K20 month boundaries). */
export function progressBoundaries(clock: DashboardClock, includeFinancials: boolean): number[] {
  const cap = clock.asOf.getTime();
  const instants = new Set<number>([cap]);
  if (includeFinancials) {
    instants.add(Math.min(clock.period.startDate.getTime() - 1, cap));
    instants.add(Math.min(clock.flowEndExclusive.getTime() - 1, cap));
    for (const month of buildRollingMonthRanges(new Date(cap + 1), DASHBOARD_DEFAULTS.monthlyPoints)) {
      instants.add(Math.min(month.startDate.getTime() - 1, cap));
      instants.add(Math.min(month.endDateExclusive.getTime() - 1, cap));
    }
  }
  return [...instants].sort((a, b) => a - b);
}

/** The ProgressEntry $match (also used by the index test). */
export const progressMatch = (companyId: ObjectIdT, projectIds: ObjectIdT[], asOf: Date) => ({ companyId, projectId: { $in: projectIds }, recordedAt: { $lte: asOf } });

/**
 * Bucket of a ProgressEntry for loadProgress(): the index of the boundary interval (B[i-1], B[i]] the entry falls in,
 * so an entry ≤ B and an entry > B never share a bucket. A balanced $cond tree (binary search: ~5 comparisons for the
 * ~27 boundaries with money) instead of a linear $switch keeps the 360k-entry perf scan cheap.
 */
export function progressBucketExpression(boundaries: readonly number[]): unknown {
  if (boundaries.length <= 1) return { $literal: 0 };
  // Interval index i ∈ [lo, hi]: interval i = (B[i-1], B[i]]; the last interval also takes anything above B[n-2].
  const tree = (lo: number, hi: number): unknown => {
    if (lo === hi) return { $literal: lo };
    const mid = Math.floor((lo + hi) / 2);
    return { $cond: [{ $lte: ["$recordedAt", new Date(boundaries[mid])] }, tree(lo, mid), tree(mid + 1, hi)] };
  };
  return tree(0, boundaries.length - 1);
}

/**
 * M08-D22: the progress aggregate runs in up to PROGRESS_CHUNKS parallel parts, each over its own projects. A work item
 * belongs to exactly one project, so grouping per part gives exactly the rows of one big aggregate; the parts let
 * MongoDB use several cores (the single $group over ~240k perf entries was ~350 ms, most of the cold budget).
 */
export const PROGRESS_CHUNKS = 4;
const PROGRESS_CHUNK_MIN_PROJECTS = 20;

export function progressChunks<T>(projectIds: readonly T[], parts = PROGRESS_CHUNKS): T[][] {
  if (projectIds.length < PROGRESS_CHUNK_MIN_PROJECTS) return [projectIds.slice()];
  const size = Math.ceil(projectIds.length / parts);
  const chunks: T[][] = [];
  for (let start = 0; start < projectIds.length; start += size) chunks.push(projectIds.slice(start, start + size));
  return chunks;
}

export async function loadProgress(companyId: ObjectIdT, projectIds: ObjectIdT[], asOf: Date, boundaries: number[], parts = PROGRESS_CHUNKS): Promise<Map<string, ProgressPoint[]>> {
  const bucket = progressBucketExpression(boundaries);
  const results = await Promise.all(
    progressChunks(projectIds, parts).map((chunk) =>
      ProgressEntry.aggregate<{ _id: ObjectIdT; p: Array<{ at: Date; q: number }> }>([
        { $match: progressMatch(companyId, chunk, asOf) },
        // Document $max compares field by field: the latest recordedAt, then the largest _id (M07's "latest" order).
        { $group: { _id: { w: "$workItemId", b: bucket }, last: { $max: { at: "$recordedAt", id: "$_id", q: "$cumulativeQuantity" } } } },
        // One small document per work item (its points) on the wire, instead of one per (work item, bucket).
        { $group: { _id: "$_id.w", p: { $push: { at: "$last.at", q: "$last.q" } } } },
      ]).allowDiskUse(true)
    )
  );
  const byItem = new Map<string, ProgressPoint[]>();
  for (const rows of results) {
    for (const row of rows) {
      byItem.set(String(row._id), row.p.map((point) => ({ at: new Date(point.at), cumulativeQuantity: Number(point.q ?? 0) })));
    }
  }
  return byItem;
}

type InvoiceRow = {
  _id: ObjectIdT;
  projectId?: ObjectIdT | null;
  invoiceKind?: string | null;
  date: Date;
  totalExcludingTax: number;
  totalIncludingTax: number;
  progressLines?: Array<{ thisAmountExclTax: number }> | null;
  advanceRecovery?: { amountExclTax?: number | null } | null;
  creditNoteOfInvoiceId?: ObjectIdT | null;
  retention?: { amount?: number | null; releasedAt?: Date | null } | null;
};
const INVOICE_FIELDS = "_id projectId invoiceKind date totalExcludingTax totalIncludingTax progressLines.thisAmountExclTax advanceRecovery.amountExclTax creditNoteOfInvoiceId retention.amount retention.releasedAt";

function toFinanceInvoice(row: InvoiceRow): FinanceInvoice & { date: Date } {
  return {
    id: String(row._id),
    invoiceKind: row.invoiceKind ?? "standard",
    totalExcludingTax: row.totalExcludingTax,
    totalIncludingTax: row.totalIncludingTax,
    progressLines: row.progressLines ?? null,
    advanceRecovery: row.advanceRecovery ?? null,
    creditNoteOfInvoiceId: row.creditNoteOfInvoiceId ? String(row.creditNoteOfInvoiceId) : null,
    retention: row.retention ?? null,
    date: new Date(row.date),
  };
}

const day = (value: Date | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null);

// ── Main ─────────────────────────────────────────────────────────────────────

export type ConstructionDashboardData = Omit<ConstructionDashboardResponse, "cached" | "generatedAt">;

export async function getConstructionDashboard(params: {
  companyId: string | ObjectIdT;
  tenant: TenantScope;
  query: ConstructionDashboardQuery;
  includeFinancials: boolean;
  clock: DashboardClock;
  /** Field staff (M08-D9): the projects the caller may reach; null = every project of the company. */
  projectIds: ObjectIdT[] | null;
}): Promise<ConstructionDashboardData> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { query, includeFinancials, clock, tenant } = params;
  const { asOf, asOfDay } = clock;
  const asOfDate = dayDate(asOfDay);

  // Test report v3 C3: `journey` is the company's chantier steps, read with the first batch (one fixed query).
  const [projects, absenceRows, journey] = await Promise.all([
    params.projectIds && params.projectIds.length === 0
      ? Promise.resolve([] as ProjectRow[])
      : loadProjects(companyId, tenant, dashboardProjectMatch({ companyId, query, projectIds: params.projectIds })),
    AbsenceRequest.find({ companyId, userId: { $ne: null }, status: "approved", startDate: { $lte: asOfDate }, endDate: { $gte: asOfDate } })
      .select("userId startDate endDate")
      .lean<Array<{ userId: ObjectIdT; startDate: Date; endDate: Date }>>(),
    getActiveWorkflow(companyId, "project"),
  ]);
  if (projects.length > DASHBOARD_DEFAULTS.maxProjects) throw new DashboardError(400, createI18nKey("construction.errors.tooManyProjects"));

  const projectIds = projects.map((row) => row._id);
  const idStrings = projectIds.map(String);
  const any = projectIds.length > 0;
  const boundaries = progressBoundaries(clock, includeFinancials);

  // Client report B6: a closed chantier leaves the default list, but its invoices are still owed. What is
  // outstanding on it is shown on its own (closedOutstandingTTC); no tile adds it to its total (P2-19 of 24 Dec 2026).
  const collectionOnly: ProjectRow[] =
    includeFinancials && !query.status.includes("completed") && !(params.projectIds && params.projectIds.length === 0)
      ? await loadCollectionOnlyProjects(tenant, dashboardProjectMatch({ companyId, query: { ...query, status: ["completed"] }, projectIds: params.projectIds }))
      : [];
  const financeIds = [...projectIds, ...collectionOnly.map((row) => row._id)];
  const anyFinance = financeIds.length > 0;

  const [workItemRows, progress, amendmentRows, assignmentRows, requirementRows, orderRows, invoiceRows, costRows, materialCosts] = await Promise.all([
    anyFinance
      ? WorkItem.find({ companyId, projectId: { $in: financeIds }, deletedAt: null }).select(WORK_ITEM_FIELDS).lean<WorkItemRow[]>()
      : Promise.resolve([] as WorkItemRow[]),
    anyFinance ? loadProgress(companyId, financeIds, asOf, boundaries) : Promise.resolve(new Map<string, ProgressPoint[]>()),
    anyFinance
      ? Amendment.find({ companyId, projectId: { $in: financeIds }, status: "accepted", deletedAt: null })
          .select("_id projectId status totals.netExclTax signing.signedAt appliedAt")
          .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; status: string; totals?: { netExclTax?: number | null } | null; signing?: { signedAt?: Date | null } | null; appliedAt?: Date | null }>>()
      : Promise.resolve([]),
    any
      ? ProjectAssignment.find({ companyId, projectId: { $in: projectIds }, deletedAt: null, startDate: { $lte: asOfDate }, endDate: { $gte: asOfDate } })
          .select("projectId userId startDate endDate")
          .lean<Array<{ projectId: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date }>>()
      : Promise.resolve([]),
    any
      ? MaterialRequirement.aggregate<{ _id: ObjectIdT; projectId: ObjectIdT; status: string; requiredQty: number; reservedQty?: number; consumedQty?: number; siteQty?: number; neededBy?: Date | null; material?: { name?: string; unit?: string } | null }>([
          { $match: { companyId, projectId: { $in: projectIds }, deletedAt: null, status: { $nin: CLOSED_REQUIREMENT_STATUSES } } },
          { $project: { _id: 1, projectId: 1, status: 1, requiredQty: 1, reservedQty: 1, consumedQty: 1, siteQty: 1, neededBy: 1, materialId: 1 } },
          {
            $lookup: {
              from: Material.collection.name,
              let: { materialId: "$materialId" },
              pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$materialId"] } } }, { $match: { companyId } }, { $project: { _id: 0, name: 1, unit: 1 } }],
              as: "material",
            },
          },
          { $set: { material: { $first: "$material" } } },
        ])
      : Promise.resolve([]),
    any
      ? PurchaseOrder.aggregate<{
          _id: ObjectIdT;
          number: string;
          projectId: ObjectIdT;
          expectedDeliveryDate?: Date | null;
          lines: Array<{ _id: ObjectIdT; materialId: ObjectIdT; requirementId?: ObjectIdT | null; description?: string; unit?: string; quantity: number; receivedQty?: number }>;
          materials: Array<{ _id: ObjectIdT; name?: string; unit?: string }>;
        }>([
          { $match: { companyId, projectId: { $in: projectIds }, deletedAt: null, status: { $in: [...OPEN_PURCHASE_ORDER_STATUSES] } } },
          {
            $project: {
              _id: 1,
              number: 1,
              projectId: 1,
              expectedDeliveryDate: 1,
              "lines._id": 1,
              "lines.materialId": 1,
              "lines.requirementId": 1,
              "lines.description": 1,
              "lines.unit": 1,
              "lines.quantity": 1,
              "lines.receivedQty": 1,
            },
          },
          {
            $lookup: {
              from: Material.collection.name,
              let: { materialIds: "$lines.materialId" },
              pipeline: [{ $match: { companyId } }, { $match: { $expr: { $in: ["$_id", "$$materialIds"] } } }, { $project: { _id: 1, name: 1, unit: 1 } }],
              as: "materials",
            },
          },
        ])
      : Promise.resolve([]),
    anyFinance && includeFinancials
      ? Invoice.find(scopedFilter(tenant, "userId", { projectId: { $in: financeIds } })).select(INVOICE_FIELDS).lean<InvoiceRow[]>()
      : Promise.resolve([] as InvoiceRow[]),
    any && includeFinancials
      ? TimeEntry.aggregate<{ cents: number }>([
          { $match: { companyId, projectId: { $in: projectIds }, deletedAt: null, date: { $lte: asOfDate } } },
          // Client report 17 Dec 2026 (R2): an entry without a snapshot uses the worker's current hourly cost rate.
          ...fallbackCostRateStages(companyId),
          { $group: { _id: "labour", cents: { $sum: labourCostCentsExpression } } },
          {
            $unionWith: {
              coll: Expense.collection.name,
              pipeline: [
                { $match: { companyId, projectId: { $in: idStrings }, deletedAt: null, expenseDate: { $lte: asOf } } },
                { $group: { _id: "expenses", cents: { $sum: "$amountExclVatCents" } } },
              ],
            },
          },
        ])
      : Promise.resolve([] as Array<{ cents: number }>),
    // Client report 24 Dec 2026 P1-10: the materials cost of Finances and Rentabilité (returns deducted).
    any && includeFinancials ? projectMaterialCosts({ companyId, projectIds, occurredAt: { $lte: asOf } }) : Promise.resolve(null),
  ]);

  // Credit notes and payments of the project invoices (the Billing tab's filters, loadProjectFinanceInputs).
  const projectOfInvoice = new Map<string, string>();
  const invoicesByProject = new Map<string, Array<FinanceInvoice & { date: Date }>>();
  const creditsByProject = new Map<string, Array<FinanceInvoice & { date: Date }>>();
  const seenCredits = new Set<string>();
  const nonCreditIds: ObjectIdT[] = [];
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  };
  for (const row of invoiceRows) {
    const projectId = String(row.projectId);
    if (row.invoiceKind === "credit_note") {
      seenCredits.add(String(row._id));
      push(creditsByProject, projectId, toFinanceInvoice(row));
    } else {
      projectOfInvoice.set(String(row._id), projectId);
      nonCreditIds.push(row._id);
      push(invoicesByProject, projectId, toFinanceInvoice(row));
    }
  }
  const [extraCredits, paymentRows] = nonCreditIds.length
    ? await Promise.all([
        Invoice.find(scopedFilter(tenant, "userId", { creditNoteOfInvoiceId: { $in: nonCreditIds }, invoiceKind: "credit_note" })).select(INVOICE_FIELDS).lean<InvoiceRow[]>(),
        Payment.find(scopedFilter(tenant, "userId", { invoiceId: { $in: nonCreditIds }, status: "succeeded" }))
          .select("invoiceId amount status paidAt createdAt")
          .lean<Array<{ invoiceId: ObjectIdT; amount: number; status?: string | null; paidAt?: Date | null; createdAt?: Date | null }>>(),
      ])
    : [[] as InvoiceRow[], [] as Array<{ invoiceId: ObjectIdT; amount: number; status?: string | null; paidAt?: Date | null; createdAt?: Date | null }>];
  for (const row of extraCredits) {
    if (seenCredits.has(String(row._id))) continue;
    const projectId = projectOfInvoice.get(String(row.creditNoteOfInvoiceId));
    if (projectId) push(creditsByProject, projectId, toFinanceInvoice(row));
  }
  const paymentsByProject = new Map<string, DashboardProjectInputs["payments"][number][]>();
  for (const row of paymentRows) {
    const projectId = projectOfInvoice.get(String(row.invoiceId));
    if (!projectId) continue;
    push(paymentsByProject, projectId, {
      invoiceId: String(row.invoiceId),
      amount: row.amount,
      status: row.status ?? "succeeded",
      paidAt: new Date(row.paidAt ?? row.createdAt ?? 0),
    });
  }

  // ── Per project ────────────────────────────────────────────────────────────
  const workItemsByProject = new Map<string, FinanceWorkItem[]>();
  for (const row of workItemRows) push(workItemsByProject, String(row.projectId), toFinanceWorkItem(row));
  const amendmentsByProject = new Map<string, DashboardProjectInputs["amendments"][number][]>();
  for (const row of amendmentRows) {
    const acceptedAt = row.signing?.signedAt ?? row.appliedAt ?? null;
    push(amendmentsByProject, String(row.projectId), {
      id: String(row._id),
      status: row.status,
      netExclTax: Number(row.totals?.netExclTax ?? 0),
      acceptedAt: acceptedAt ? new Date(acceptedAt) : null,
    });
  }

  const assigned = assignedUsersByProject(
    assignmentRows.map((row) => ({ projectId: String(row.projectId), userId: String(row.userId), startDate: day(row.startDate)!, endDate: day(row.endDate)! })),
    asOfDay
  );
  // Client report 24 Dec 2026 P2-19: the team of a chantier is the one of its page (the person in charge and the team),
  // plus the people planned on it today — « 0 personne » is a chantier without a team.
  for (const row of projects) {
    const users = assigned.get(String(row._id)) ?? new Set<string>();
    for (const id of [row.supervisorId, ...(row.teamUserIds ?? [])]) if (id) users.add(String(id));
    if (users.size > 0) assigned.set(String(row._id), users);
  }
  const absent = absentUsersOn(
    absenceRows.map((row) => ({ userId: String(row.userId), startDate: day(row.startDate)!, endDate: day(row.endDate)! })),
    asOfDay
  );

  const alertProjects = new Map<string, AlertProject>();
  for (const row of projects) {
    alertProjects.set(String(row._id), { id: String(row._id), name: row.name, number: row.number, status: row.status, startDate: day(row.startDate) });
  }
  const requirements: AlertRequirement[] = requirementRows.map((row) => ({
    id: String(row._id),
    projectId: String(row.projectId),
    materialName: row.material?.name ?? "",
    unit: row.material?.unit ?? null,
    status: row.status,
    requiredQty: Number(row.requiredQty ?? 0),
    // Delivered on site covers the need like a reservation (client report 24 Dec 2026 P1-09).
    reservedQty: Number(row.reservedQty ?? 0) + Number(row.siteQty ?? 0),
    consumedQty: Number(row.consumedQty ?? 0),
    neededBy: day(row.neededBy),
  }));
  const lines: AlertPurchaseOrderLine[] = orderRows.flatMap((order) => {
    const materials = new Map(order.materials.map((material) => [String(material._id), material]));
    return order.lines.map((line) => {
      const material = materials.get(String(line.materialId));
      return {
        purchaseOrderId: String(order._id),
        purchaseOrderNumber: order.number,
        lineId: String(line._id),
        projectId: String(order.projectId),
        requirementId: line.requirementId ? String(line.requirementId) : null,
        materialName: material?.name || line.description || "",
        unit: line.unit || material?.unit || null,
        quantity: Number(line.quantity ?? 0),
        receivedQty: Number(line.receivedQty ?? 0),
        expectedDate: day(order.expectedDeliveryDate),
      };
    });
  });
  // Shortage scope: active projects and those starting within the upcoming horizon (at least 14 days, M08-D8; the
  // golden P2 starts 26 days after asOf inside the default 30-day horizon and must raise its shortage).
  const materials = materialAlerts({
    projects: alertProjects,
    requirements,
    lines,
    asOfDay,
    horizonDays: Math.max(DASHBOARD_DEFAULTS.materialHorizonDays, query.upcomingDays),
  });

  const noFlows: ProjectFlows = { completedHT: 0, invoicedHT: 0, paymentsTTC: 0 };
  const computed: Array<ComputedProject & { row: ProjectRow; inputs: DashboardProjectInputs; schedule: ReturnType<typeof computeScheduleStatus> }> = [];
  const delays: DashboardDelayAlert[] = [];
  for (const row of projects) {
    const id = String(row._id);
    const inputs: DashboardProjectInputs = {
      workItems: workItemsByProject.get(id) ?? [],
      progress,
      amendments: amendmentsByProject.get(id) ?? [],
      invoices: invoicesByProject.get(id) ?? [],
      creditNotes: creditsByProject.get(id) ?? [],
      payments: paymentsByProject.get(id) ?? [],
      budgetHT: typeof row.budgetExclTax === "number" ? Math.round(row.budgetExclTax * 100) : null,
    };
    const financials: ProjectDashboardFinancials = computeProjectDashboardFinancials(inputs, asOf);
    const flows = includeFinancials ? projectFlowsBetween(inputs, clock.period.startDate, clock.flowEndExclusive) : noFlows;
    const project = { status: row.status, startDate: day(row.startDate), endDate: day(row.endDate) };
    const schedule = computeScheduleStatus({ ...project, progressPct: financials.progressPct, asOfDay, behindThresholdPts: query.behindThresholdPts });
    const delay = delayAlertOf({ id, name: row.name, number: row.number, endDate: project.endDate }, schedule, financials.progressPct);
    if (delay) delays.push(delay);
    computed.push({
      id,
      status: row.status,
      active: isActiveAt(project, asOfDay),
      upcoming: isUpcomingAt(project, asOfDay, query.upcomingDays),
      delayed: schedule.overdue || schedule.behind,
      progressPct: financials.progressPct,
      financials,
      flows,
      row,
      inputs,
      schedule,
    });
  }

  const totals = aggregateDashboard(computed);
  let closedOutstandingTTC = 0;
  for (const row of collectionOnly) {
    const id = String(row._id);
    const inputs: DashboardProjectInputs = {
      workItems: workItemsByProject.get(id) ?? [],
      progress,
      amendments: amendmentsByProject.get(id) ?? [],
      invoices: invoicesByProject.get(id) ?? [],
      creditNotes: creditsByProject.get(id) ?? [],
      payments: paymentsByProject.get(id) ?? [],
      budgetHT: typeof row.budgetExclTax === "number" ? Math.round(row.budgetExclTax * 100) : null,
    };
    const financials = computeProjectDashboardFinancials(inputs, asOf);
    // Client report 24 Dec 2026 P2-19: every tile covers the same chantiers; what is still owed on closed ones (B6)
    // stays visible as its own line under « Reste à encaisser ».
    closedOutstandingTTC += financials.outstandingTTC;
  }
  const team = computeTeam(assigned, absent);
  const alertsByProject = new Map<string, number>();
  for (const alert of [...delays, ...materials]) alertsByProject.set(alert.projectId, (alertsByProject.get(alert.projectId) ?? 0) + 1);

  const rows: DashboardProjectRow[] = computed.map((project) => {
    const users = assigned.get(project.id) ?? new Set<string>();
    let absentCount = 0;
    for (const userId of users) if (absent.has(userId)) absentCount += 1;
    return {
      projectId: project.id,
      number: project.row.number,
      name: project.row.name,
      clientName: project.row.clientName || null,
      supervisor: project.row.supervisorId && project.row.supervisorName ? { id: String(project.row.supervisorId), name: project.row.supervisorName } : null,
      status: project.status,
      ...(project.row.workflowStep ? { workflowStep: project.row.workflowStep } : {}),
      startDate: day(project.row.startDate),
      endDate: day(project.row.endDate),
      progressPct: project.progressPct,
      expectedPct: project.schedule.expectedPct,
      scheduleStatus: project.schedule.scheduleStatus,
      teamCount: users.size,
      absentCount,
      alertsCount: alertsByProject.get(project.id) ?? 0,
      href: projectHref(project.id),
      contractualHT: project.financials.contractualHT,
      completedHT: project.financials.completedHT,
      invoicedHT: project.financials.invoicedHT,
      completedNotInvoicedHT: project.financials.completedNotInvoicedHT,
    };
  });
  // M08-D13: schedule=delayed filters the TABLE only (after computing, before sorting / paginating).
  const tableRows = query.schedule === "delayed" ? rows.filter((row) => row.scheduleStatus !== "on_track") : rows;
  sortRows(tableRows, query.sort, query.order);
  const total = tableRows.length;
  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const items = tableRows.slice((query.page - 1) * query.limit, query.page * query.limit);

  const costs = costRows.reduce((sum, row) => sum + (Number(row.cents) || 0), 0) + Math.round((materialCosts?.costs ?? []).reduce((sum, row) => sum + row.amount, 0) * 100);
  const money = includeFinancials ? { ...totals.money, closedOutstandingTTC, marginIndicator: totals.money.completedHT - costs } : undefined;
  const months = includeFinancials ? buildRollingMonthRanges(new Date(asOf.getTime() + 1), DASHBOARD_DEFAULTS.monthlyPoints) : [];

  // Test report v3 C3: the chart follows the chantier journey (steps), like the list and the chantier page.
  const stepRows = stepBreakdown(
    computed.map((project) => ({ status: project.row.status, workflowStep: project.row.workflowStep ?? null })),
    journey ? { steps: (journey.steps ?? []) as WorkflowStepLike[] } : null
  );

  const data: ConstructionDashboardData = {
    success: true,
    asOf: asOf.toISOString(),
    filters: {
      period: { kind: clock.period.kind, label: clock.period.label, startDate: day(clock.period.startDate)!, endDateExclusive: day(clock.period.endDateExclusive)! },
      status: query.status,
      supervisorId: query.supervisorId,
      clientId: query.clientId,
      search: query.search,
      upcomingDays: query.upcomingDays,
      behindThresholdPts: query.behindThresholdPts,
      page: query.page,
      limit: query.limit,
      sort: query.sort,
      order: query.order,
      schedule: query.schedule ?? null,
    },
    kpis: { projects: totals.projects, team, ...(money ? { money } : {}) },
    projects: { items, pagination: { page: query.page, limit: query.limit, total, totalPages } },
    alerts: { delays: sortDelayAlerts(delays), materials },
    charts: {
      ...(includeFinancials ? { monthly: monthlySeries(computed.map((project) => project.inputs), months, asOf) } : {}),
      statusBreakdown: statusBreakdown(computed),
      ...(stepRows ? { stepBreakdown: stepRows } : {}),
      progressDistribution: progressDistribution(computed),
    },
  };
  return includeFinancials ? data : stripDashboardMoney(data);
}

function sortRows(rows: DashboardProjectRow[], sort: ConstructionDashboardQuery["sort"], order: "asc" | "desc") {
  const direction = order === "asc" ? 1 : -1;
  const tie = (a: DashboardProjectRow, b: DashboardProjectRow) => a.name.localeCompare(b.name) || a.projectId.localeCompare(b.projectId);
  rows.sort((a, b) => {
    if (sort === "name") return direction * a.name.localeCompare(b.name) || a.projectId.localeCompare(b.projectId);
    if (sort === "endDate") {
      // Projects without an end date always last.
      if (a.endDate === b.endDate) return tie(a, b);
      if (a.endDate === null) return 1;
      if (b.endDate === null) return -1;
      return direction * a.endDate.localeCompare(b.endDate) || tie(a, b);
    }
    const value = (row: DashboardProjectRow) => Number(row[sort] ?? 0);
    return direction * (value(a) - value(b)) || tie(a, b);
  });
}
