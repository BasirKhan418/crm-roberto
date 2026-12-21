/**
 * M03/B6: basic profitability (projectFinancials:view only) and the users' hourly cost rates.
 *
 * Sources, all filtered by { companyId } in the FIRST $match and limited to the caller's visible projects:
 * - revenue: invoices linked to the project (Invoice.projectId), excl. VAT, except cancelled/credit statuses and
 *   credit notes (M03-D40). A project without any linked invoice uses its ACCEPTED quotes instead
 *   (`revenueEstimated: true`).
 * - labour: TimeEntry hours × costRateSnapshot (per entry, lib/profitability/compute.ts); a null snapshot falls back to the
 *   worker's current hourlyCostRate (client report 17 Dec 2026, R2). No rate at all → hoursWithoutRate.
 * - expenses: Expense.projectId is a String (M03 §9) → matched on the project id strings, amountExclVatCents / 100.
 * - expenses whose category is « Matériaux » (canonical key / slug, lib/profitability/expense-bucket.ts) count as materials.
 * - materials (M06-D11): Σ per stock consumption of roundMoney(quantity × unitCostExclTax), the material's purchase price
 *   stored on the movement when it was consumed; summed in the query like labour (each movement rounded once).
 *   purchases stay 0: purchase-order receipts feed the stock, counting them too would count the same material twice.
 * Dates: invoices/quotes by `date`, expenses by `expenseDate` (Europe/Luxembourg days), time entries by their
 * calendar `date` (00:00 UTC). Months are "YYYY-MM" in Europe/Luxembourg (UTC for time entries' calendar days).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import { signedByInvoiceKind } from "@/lib/invoices/kind";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import Expense from "@/db/models/Expense";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import StockMovement from "@/db/models/StockMovement";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { projectVisibilityFilter, type ProjectAccess } from "@/db/repository/project";
import { createI18nKey } from "@/lib/i18n/messages";
import { materialCostCentsExpression } from "@/lib/materials/overview";
import { computeProjectProfitability, type LabourLine, type ProfitabilityResult } from "@/lib/profitability/compute";
import { isMaterialExpenseCategory, type ExpenseCategoryLike } from "@/lib/profitability/expense-bucket";
import { roundedCentsExpression, roundQty } from "@/lib/money";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { fallbackCostRateStages } from "@/db/repository/time-entry-rate";
import { BUSINESS_TIME_ZONE, zonedMidnight } from "@/lib/tasks/dates";
import { dayToDate } from "@/lib/time-entries/rules";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type ProfitabilityRepoResult<T> = { success: true; data: T } | Failure;

export const PROFITABILITY_GROUPS = ["project", "client", "month"] as const;
export type ProfitabilityGroupBy = (typeof PROFITABILITY_GROUPS)[number];

/**
 * M03-D40: statuses / kinds that never count as revenue. INVOICE_STATUS has neither today (unpaid, partial_paid,
 * paid, overdue). M07/B7: credit notes (`invoiceKind: "credit_note"`) are SUBTRACTED from the revenue (signed sum);
 * a project with only credit notes is not "invoiced" (its revenue stays estimated from the accepted quote).
 */
export const NON_REVENUE_INVOICE_STATUSES = ["cancelled", "credit"] as const;
const REVENUE_STATUS_FILTER = { status: { $nin: [...NON_REVENUE_INVOICE_STATUSES] } };
const REVENUE_INVOICE_FILTER = { ...REVENUE_STATUS_FILTER, invoiceKind: { $ne: "credit_note" } };

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

export type DayRange = { from?: string; to?: string };

/** [from 00:00, to + 1 day 00:00) in Europe/Luxembourg for business dates. */
function businessDateFilter(range: DayRange): Record<string, Date> | null {
  if (!range.from && !range.to) return null;
  const filter: Record<string, Date> = {};
  if (range.from) {
    const [y, m, d] = range.from.split("-").map(Number);
    filter.$gte = zonedMidnight(y, m, d);
  }
  if (range.to) {
    const [y, m, d] = range.to.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    filter.$lt = zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  }
  return filter;
}

/** Calendar-day filter for TimeEntry.date (00:00 UTC). */
function calendarDayFilter(range: DayRange): Record<string, Date> | null {
  if (!range.from && !range.to) return null;
  return { ...(range.from ? { $gte: dayToDate(range.from) } : {}), ...(range.to ? { $lte: dayToDate(range.to) } : {}) };
}

const monthOf = (field: string, timezone: string) => ({ $dateToString: { format: "%Y-%m", date: field, timezone } });

/**
 * M03-D70: one time entry's labour cost in cents, rounded exactly like lib/money.ts roundMoney(hours × rate) with
 * lib/money.ts roundedCentsExpression (half-cent ties round up like roundMoney since M06/T1; checked over 0.25–24 h ×
 * 0.01–10,000.00 €/h in tests/integration/profitability/aggregation.test.ts). 0 without a numeric rate.
 * Client report 17 Dec 2026 (R2): put fallbackCostRateStages() before it so a null snapshot uses the worker's rate.
 * Summing these per group keeps "each entry rounded once" without one group per (rate, hours) pair.
 */
export const labourCostCentsExpression = {
  $cond: [
    { $isNumber: "$costRateSnapshot" },
    roundedCentsExpression({ $multiply: ["$hours", "$costRateSnapshot"] }),
    0,
  ],
};

type ProjectInfo = {
  _id: ObjectIdT;
  number: string;
  name: string;
  clientId: ObjectIdT;
  budget?: { amountExclTax?: number | null } | null;
  status?: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
};

/** One bucket of raw amounts (per project, and per month when the report groups by month; else month is ""). */
type Bucket = { projectId: string; month: string; revenue: number; estimated: boolean; expenses: number; labour: LabourLine[]; materials: number };

async function collectBuckets(params: {
  companyId: ObjectIdT;
  projects: ProjectInfo[];
  range: DayRange;
  /** Split each project's amounts per month (groupBy=month only; M03-D70). */
  byMonth: boolean;
}): Promise<Bucket[]> {
  const { companyId, projects, range, byMonth } = params;
  if (projects.length === 0) return [];
  const projectIds = projects.map((project) => project._id);
  const projectIdStrings = projectIds.map(String);
  const businessDates = businessDateFilter(range);
  const calendarDays = calendarDayFilter(range);
  const month = (field: string, timezone: string) => (byMonth ? { m: monthOf(field, timezone) } : {});

  const invoiced = await Invoice.distinct("projectId", { companyId, projectId: { $in: projectIds }, ...REVENUE_INVOICE_FILTER });
  const invoicedSet = new Set(invoiced.map(String));
  const estimatedIds = projectIds.filter((id) => !invoicedSet.has(String(id)));
  // Client report 16 Dec 2026: expenses filed under a « Matériaux » category feed the materials bar, not « Dépenses ».
  const categories = await ExpenseCategory.find({ companyId })
    .select("_id canonicalKey slug name nameEn nameFr")
    .lean<Array<ExpenseCategoryLike & { _id: ObjectIdT }>>();
  const materialCategoryIds = categories.filter((category) => isMaterialExpenseCategory(category)).map((category) => category._id);

  const [invoices, quotes, expenses, labour, materials] = await Promise.all([
    Invoice.aggregate<{ _id: { p: ObjectIdT; m?: string }; total: number }>([
      { $match: { companyId, projectId: { $in: projectIds }, ...REVENUE_STATUS_FILTER, ...(businessDates ? { date: businessDates } : {}) } },
      { $group: { _id: { p: "$projectId", ...month("$date", BUSINESS_TIME_ZONE) }, total: { $sum: signedByInvoiceKind("$totalExcludingTax") } } },
    ]),
    estimatedIds.length
      ? Quote.aggregate<{ _id: { p: ObjectIdT; m?: string }; total: number }>([
          { $match: { companyId, projectId: { $in: estimatedIds }, status: "accepted", ...(businessDates ? { date: businessDates } : {}) } },
          { $group: { _id: { p: "$projectId", ...month("$date", BUSINESS_TIME_ZONE) }, total: { $sum: "$totalExcludingTax" } } },
        ])
      : Promise.resolve([]),
    Expense.aggregate<{ _id: { p: string; m?: string; mat: boolean }; cents: number }>([
      { $match: { companyId, projectId: { $in: projectIdStrings }, deletedAt: null, ...(businessDates ? { expenseDate: businessDates } : {}) } },
      {
        $group: {
          _id: { p: "$projectId", ...month("$expenseDate", BUSINESS_TIME_ZONE), mat: { $in: [{ $ifNull: ["$categoryId", null] }, materialCategoryIds] } },
          cents: { $sum: "$amountExclVatCents" },
        },
      },
    ]),
    // M03-D70: one row per project (and month), with and without a rate; each entry's cost is rounded in the query.
    TimeEntry.aggregate<{ _id: { p: ObjectIdT; m?: string; rated: boolean }; hours: number; cents: number }>([
      { $match: { companyId, projectId: { $in: projectIds }, deletedAt: null, ...(calendarDays ? { date: calendarDays } : {}) } },
      // Client report 17 Dec 2026 (R2): an entry without a snapshot uses the worker's current hourly cost rate.
      ...fallbackCostRateStages(companyId),
      {
        $group: {
          _id: { p: "$projectId", ...month("$date", "UTC"), rated: { $isNumber: "$costRateSnapshot" } },
          hours: { $sum: "$hours" },
          cents: { $sum: labourCostCentsExpression },
        },
      },
    ]),
    // M06-D11: material consumptions, each movement's cost rounded once in the query (index {companyId, projectId, type}).
    StockMovement.aggregate<{ _id: { p: ObjectIdT; m?: string }; cents: number }>([
      { $match: { companyId, projectId: { $in: projectIds }, type: "consumption", ...(businessDates ? { occurredAt: businessDates } : {}) } },
      { $group: { _id: { p: "$projectId", ...month("$occurredAt", BUSINESS_TIME_ZONE) }, cents: { $sum: materialCostCentsExpression } } },
    ]),
  ]);

  const buckets = new Map<string, Bucket>();
  const bucket = (projectId: unknown, monthKey: string | undefined): Bucket => {
    const month = monthKey ?? "";
    const key = `${String(projectId)}|${month}`;
    let value = buckets.get(key);
    if (!value) {
      value = { projectId: String(projectId), month, revenue: 0, estimated: false, expenses: 0, labour: [], materials: 0 };
      buckets.set(key, value);
    }
    return value;
  };
  // Test report v3 C10: invoice and quote totals are stored in cents; the report is in euros like the costs.
  for (const row of invoices) bucket(row._id.p, row._id.m).revenue += (Number(row.total) || 0) / 100;
  for (const row of quotes) {
    const target = bucket(row._id.p, row._id.m);
    target.revenue += (Number(row.total) || 0) / 100;
    target.estimated = true;
  }
  // Test report v3 C10 / I12: a chantier entered by hand (no invoice, no accepted quote) is estimated at its contract
  // amount (budget, euros excl. VAT). Not split per month: the contract has no date.
  if (!byMonth) {
    const quoted = new Set(quotes.map((row) => String(row._id.p)));
    for (const project of projects) {
      const id = String(project._id);
      const budget = project.budget?.amountExclTax;
      if (invoicedSet.has(id) || quoted.has(id) || typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) continue;
      const target = bucket(project._id, undefined);
      target.revenue += budget;
      target.estimated = true;
    }
  }
  for (const row of expenses) {
    const target = bucket(row._id.p, row._id.m);
    if (row._id.mat) target.materials += (Number(row.cents) || 0) / 100;
    else target.expenses += (Number(row.cents) || 0) / 100;
  }
  for (const row of materials) bucket(row._id.p, row._id.m).materials += (Number(row.cents) || 0) / 100;
  for (const row of labour) {
    // `rate` only says whether the hours are costed (LabourLine: null = no rate); the cost is the pre-rounded sum.
    bucket(row._id.p, row._id.m).labour.push(
      row._id.rated ? { hours: row.hours, rate: 1, cost: (Number(row.cents) || 0) / 100 } : { hours: row.hours, rate: null }
    );
  }
  // Projects without invoices are "estimated" even when no accepted quote falls in the period.
  for (const value of buckets.values()) {
    if (!invoicedSet.has(value.projectId)) value.estimated = true;
  }
  return [...buckets.values()];
}

function combine(buckets: Bucket[], budgetExclTax: number | null = null): ProfitabilityResult {
  return computeProjectProfitability({
    revenueExclTax: buckets.reduce((sum, item) => sum + item.revenue, 0),
    revenueEstimated: buckets.some((item) => item.estimated && item.revenue !== 0),
    labour: buckets.flatMap((item) => item.labour),
    expensesExclTax: buckets.reduce((sum, item) => sum + item.expenses, 0),
    materialsExclTax: buckets.reduce((sum, item) => sum + item.materials, 0),
    purchasesExclTax: 0,
    budgetExclTax,
  });
}

/**
 * Client report I3: the budget (euros HT, frozen at creation from the quote) plus the accepted amendments (cents), so
 * « Budget consommé » follows the contract like the Billing tab's « Total du marché ».
 */
async function withAcceptedAmendments<T extends ProjectInfo>(companyId: ObjectIdT, projects: T[]): Promise<T[]> {
  const budgeted = projects.filter((project) => typeof project.budget?.amountExclTax === "number");
  if (budgeted.length === 0) return projects;
  const rows = await Amendment.aggregate<{ _id: ObjectIdT; cents: number }>([
    { $match: { companyId, projectId: { $in: budgeted.map((project) => project._id) }, status: "accepted", deletedAt: null } },
    { $group: { _id: "$projectId", cents: { $sum: { $ifNull: ["$totals.netExclTax", 0] } } } },
  ]);
  if (rows.length === 0) return projects;
  const extra = new Map(rows.map((row) => [String(row._id), (Number(row.cents) || 0) / 100]));
  return projects.map((project) => {
    const add = extra.get(String(project._id));
    if (!add || typeof project.budget?.amountExclTax !== "number") return project;
    return { ...project, budget: { ...project.budget, amountExclTax: Math.round((project.budget.amountExclTax + add) * 100) / 100 } };
  });
}

function budgetOf(project: ProjectInfo): number | null {
  const amount = project.budget?.amountExclTax;
  return typeof amount === "number" && Number.isFinite(amount) ? amount : null;
}

const PROJECT_SELECT = "_id number name clientId budget status startDate endDate";

/** Test report v3 C10: a chantier belongs to the period unless cancelled or entirely outside it (no date = open). */
function projectInPeriod(project: ProjectInfo, range: DayRange): boolean {
  if (project.status === "cancelled") return false;
  const start = project.startDate ? new Date(project.startDate).toISOString().slice(0, 10) : null;
  const end = project.endDate ? new Date(project.endDate).toISOString().slice(0, 10) : null;
  if (range.to && start && start > range.to) return false;
  if (range.from && end && end < range.from) return false;
  return true;
}

export type ProjectProfitability = ProfitabilityResult & {
  projectId: string;
  number: string;
  name: string;
  budgetExclTax: number | null;
  range: DayRange;
  byUser: Array<{ userId: string; userName: string | null; hours: number; hoursWithoutRate: number; labourCost: number }>;
};

/** GET /api/projects/[id]/profitability: one visible project, all time or within [from, to]. */
export async function getProjectProfitability(params: {
  companyId: IdLike;
  access: ProjectAccess;
  id: string;
  range?: DayRange;
}): Promise<ProjectProfitability | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  const companyId = oid(params.companyId);
  const visibility = projectVisibilityFilter(params.access);
  const found = await Project.findOne({ _id: oid(params.id), companyId, deletedAt: null, ...(visibility ?? {}) })
    .select(PROJECT_SELECT)
    .lean<ProjectInfo | null>();
  if (!found) return null;
  const [project] = await withAcceptedAmendments(companyId, [found]);
  const range = params.range ?? {};
  const calendarDays = calendarDayFilter(range);

  const [buckets, perUser] = await Promise.all([
    collectBuckets({ companyId, projects: [project], range, byMonth: false }),
    TimeEntry.aggregate<{ _id: { u: ObjectIdT; r: number | null; h: number }; count: number }>([
      { $match: { companyId, projectId: project._id, deletedAt: null, ...(calendarDays ? { date: calendarDays } : {}) } },
      // Client report 17 Dec 2026 (R2): same fallback per person.
      ...fallbackCostRateStages(companyId),
      { $group: { _id: { u: "$userId", r: "$costRateSnapshot", h: "$hours" }, count: { $sum: 1 } } },
    ]),
  ]);

  const users = new Map<string, { hours: number; hoursWithoutRate: number; lines: LabourLine[] }>();
  for (const row of perUser) {
    const key = String(row._id.u);
    const entry = users.get(key) ?? { hours: 0, hoursWithoutRate: 0, lines: [] };
    const rate = typeof row._id.r === "number" ? row._id.r : null;
    entry.hours += row._id.h * row.count;
    if (rate === null) entry.hoursWithoutRate += row._id.h * row.count;
    entry.lines.push({ hours: row._id.h, rate, count: row.count });
    users.set(key, entry);
  }
  const names = users.size
    ? await User.find({ _id: { $in: [...users.keys()].map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>()
    : [];
  const nameOf = new Map(names.map((row) => [String(row._id), row.name]));

  return {
    projectId: String(project._id),
    number: project.number,
    name: project.name,
    budgetExclTax: budgetOf(project),
    range,
    ...combine(buckets, budgetOf(project)),
    byUser: [...users.entries()]
      .map(([userId, entry]) => ({
        userId,
        userName: nameOf.get(userId) ?? null,
        hours: roundQty(entry.hours),
        hoursWithoutRate: roundQty(entry.hoursWithoutRate),
        labourCost: computeProjectProfitability({ revenueExclTax: 0, labour: entry.lines, expensesExclTax: 0 }).labourCost,
      }))
      .sort((a, b) => (a.userName ?? "").localeCompare(b.userName ?? "")),
  };
}

export type ProfitabilityRow = ProfitabilityResult & {
  key: string;
  label: string;
  /** groupBy=project only. */
  number?: string;
  clientId?: string;
  clientName?: string | null;
  projectCount: number;
};

export type ProfitabilityReport = {
  groupBy: ProfitabilityGroupBy;
  range: DayRange;
  items: ProfitabilityRow[];
  totals: ProfitabilityResult & { projectCount: number };
};

function clientLabel(client: { fullName?: string | null; companyName?: string | null } | undefined): string | null {
  if (!client) return null;
  return client.companyName?.trim() || client.fullName?.trim() || null;
}

/**
 * GET /api/profitability: per project, client or month over the caller's visible projects (M03-D43). Groups
 * without revenue, cost or hours in the period are omitted.
 */
export async function getProfitabilityReport(params: {
  companyId: IdLike;
  access: ProjectAccess;
  groupBy: ProfitabilityGroupBy;
  range?: DayRange;
}): Promise<ProfitabilityReport> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const range = params.range ?? {};
  const visibility = projectVisibilityFilter(params.access);
  const projects = await withAcceptedAmendments(
    companyId,
    await Project.find({ companyId, deletedAt: null, ...(visibility ?? {}) }).select(PROJECT_SELECT).lean<ProjectInfo[]>()
  );
  const projectOf = new Map(projects.map((project) => [String(project._id), project]));
  const buckets = await collectBuckets({ companyId, projects, range, byMonth: params.groupBy === "month" });

  const clientIds = [...new Set(projects.map((project) => String(project.clientId)))];
  const clients = params.groupBy === "month" || clientIds.length === 0
    ? []
    : await Client.find({ _id: { $in: clientIds.map(oid) }, companyId }).select("_id fullName companyName").lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string }>>();
  const clientOf = new Map(clients.map((client) => [String(client._id), client]));

  const groups = new Map<string, Bucket[]>();
  for (const item of buckets) {
    const project = projectOf.get(item.projectId);
    if (!project) continue;
    const key = params.groupBy === "project" ? item.projectId : params.groupBy === "client" ? String(project.clientId) : item.month;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }

  const items: ProfitabilityRow[] = [];
  for (const [key, group] of groups) {
    const projectCount = new Set(group.map((item) => item.projectId)).size;
    if (params.groupBy === "project") {
      const project = projectOf.get(key)!;
      const client = clientOf.get(String(project.clientId));
      items.push({
        key,
        label: project.name,
        number: project.number,
        clientId: String(project.clientId),
        clientName: clientLabel(client),
        projectCount,
        ...combine(group, budgetOf(project)),
      });
    } else if (params.groupBy === "client") {
      items.push({ key, label: clientLabel(clientOf.get(key)) ?? key, projectCount, ...combine(group) });
    } else {
      items.push({ key, label: key, projectCount, ...combine(group) });
    }
  }
  // Test report v3 C10: by project, every chantier of the period is listed, with or without figures yet.
  if (params.groupBy === "project") {
    const listed = new Set(items.map((row) => row.key));
    for (const project of projects) {
      if (listed.has(String(project._id)) || !projectInPeriod(project, range)) continue;
      const client = clientOf.get(String(project.clientId));
      items.push({
        key: String(project._id),
        label: project.name,
        number: project.number,
        clientId: String(project.clientId),
        clientName: clientLabel(client),
        projectCount: 1,
        ...combine([], budgetOf(project)),
      });
    }
  }
  const active =
    params.groupBy === "project"
      ? items
      : items.filter((row) => row.revenue !== 0 || row.totalCost !== 0 || row.labourHours !== 0);
  active.sort((a, b) =>
    params.groupBy === "month" ? a.key.localeCompare(b.key) : params.groupBy === "project" ? (a.number ?? "").localeCompare(b.number ?? "") : a.label.localeCompare(b.label)
  );

  return {
    groupBy: params.groupBy,
    range,
    items: active,
    totals: { ...combine(buckets), projectCount: params.groupBy === "project" ? active.length : new Set(buckets.map((item) => item.projectId)).size },
  };
}

/** PATCH /api/settings/users/[id]/cost-rate: the target must belong to the company (else 404). Audited. */
export async function setUserHourlyCostRate(params: {
  companyId: IdLike;
  actorId: string;
  userId: string;
  hourlyCostRate: number | null;
  ipAddress?: string | null;
}): Promise<ProfitabilityRepoResult<{ _id: string; name: string; hourlyCostRate: number | null }>> {
  if (!isValidId(params.userId)) return fail(404, "users.userNotFound");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await User.findOne({ _id: oid(params.userId), companyId }).select("_id name hourlyCostRate").lean<{ _id: ObjectIdT; name: string; hourlyCostRate?: number | null } | null>();
  if (!existing) return fail(404, "users.userNotFound");
  const previous = typeof existing.hourlyCostRate === "number" ? existing.hourlyCostRate : null;
  if (previous !== params.hourlyCostRate) {
    await User.updateOne({ _id: existing._id, companyId }, { $set: { hourlyCostRate: params.hourlyCostRate } }, { runValidators: true });
    // Client report B1: hours logged before the rate existed kept a null snapshot forever (labour = 0, margin ~100 %).
    // Fill only the entries that never had a rate; entries with a rate keep their historical snapshot.
    if (typeof params.hourlyCostRate === "number") {
      await TimeEntry.updateMany(
        { companyId, userId: existing._id, deletedAt: null, $or: [{ costRateSnapshot: null }, { costRateSnapshot: { $exists: false } }] },
        { $set: { costRateSnapshot: params.hourlyCostRate } }
      );
      await invalidateConstructionDashboard(companyId); // margin indicator costs change; never throws.
    }
    await recordAuditLog({
      entityType: "user",
      entityId: String(existing._id),
      companyId: String(companyId),
      action: "updated",
      fieldName: "hourlyCostRate",
      oldValue: previous,
      newValue: params.hourlyCostRate,
      performedBy: params.actorId,
      ipAddress: params.ipAddress ?? null,
    });
  }
  return { success: true, data: { _id: String(existing._id), name: existing.name, hourlyCostRate: params.hourlyCostRate } };
}

/**
 * Client spec 21 Dec 2026 §3.4: Settings › Users « Voir les prix ». false = the user never sees project prices
 * (extra-work report, progress values, amendments…), null = the role decides. Audited.
 */
export async function setUserPriceVisibility(params: {
  companyId: IdLike;
  actorId: string;
  userId: string;
  canSeePrices: boolean | null;
  ipAddress?: string | null;
}): Promise<ProfitabilityRepoResult<{ _id: string; name: string; canSeePrices: boolean | null }>> {
  if (!isValidId(params.userId)) return fail(404, "users.userNotFound");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await User.findOne({ _id: oid(params.userId), companyId }).select("_id name canSeePrices").lean<{ _id: ObjectIdT; name: string; canSeePrices?: boolean | null } | null>();
  if (!existing) return fail(404, "users.userNotFound");
  const previous = typeof existing.canSeePrices === "boolean" ? existing.canSeePrices : null;
  if (previous !== params.canSeePrices) {
    await User.updateOne({ _id: existing._id, companyId }, { $set: { canSeePrices: params.canSeePrices } });
    await recordAuditLog({
      entityType: "user",
      entityId: String(existing._id),
      companyId: String(companyId),
      action: "updated",
      fieldName: "canSeePrices",
      oldValue: previous,
      newValue: params.canSeePrices,
      performedBy: params.actorId,
      ipAddress: params.ipAddress ?? null,
    });
  }
  return { success: true, data: { _id: String(existing._id), name: existing.name, canSeePrices: params.canSeePrices } };
}
