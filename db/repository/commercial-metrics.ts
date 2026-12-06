/**
 * Super Admin commercial dashboard: registrations, trials (running / ending / expired / converted, conversion rate),
 * paying subscribers, MRR / ARR from the catalogue prices (plan + paid add-on modules), revenue by plan and by module,
 * licences past due, cancellations and churn, the revenue evolution (daily snapshots written by the trial pass) and
 * the resource consumption (OCR, AI, documents, emails, storage).
 *
 * Until M11 (Stripe) the amounts are estimated from the prices of the catalogue, not from real payments.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanyRegistration from "@/db/models/CompanyRegistration";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompanyUsage from "@/db/models/CompanyUsage";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import PlatformMetricSnapshot from "@/db/models/PlatformMetricSnapshot";
import UsageCounter, { CONSUMPTION_METRICS, type ConsumptionMetric } from "@/db/models/UsageCounter";
import { businessToday } from "@/lib/calendar/view";
import { percent, REVENUE_STATUSES, subscriptionRevenue, type PriceRow, type RevenueSubscription } from "@/lib/trial/commercial";
import { TRIAL_PLAN_KEY } from "@/lib/trial/config";
import { usagePeriod } from "@/lib/usage/quotas";

const DAY_MS = 86_400_000;
const GB = 1024 ** 3;

type SubscriptionRow = RevenueSubscription & { companyId: mongoose.Types.ObjectId; cancelledAt?: Date | null; status: string };

async function priceMaps(): Promise<{ plans: Map<string, PriceRow>; modules: Map<string, PriceRow>; planNames: Map<string, { en: string; fr: string }>; moduleNames: Map<string, { en: string; fr: string }> }> {
  const [plans, modules] = await Promise.all([
    Plan.find({}).select("key name prices").lean<Array<{ key: string; name?: { en?: string; fr?: string }; prices?: PriceRow }>>(),
    ModuleDefinition.find({}).select("key name prices").lean<Array<{ key: string; name?: { en?: string; fr?: string }; prices?: PriceRow }>>(),
  ]);
  return {
    plans: new Map(plans.map((plan) => [plan.key, plan.prices ?? {}])),
    modules: new Map(modules.map((module) => [module.key, module.prices ?? {}])),
    planNames: new Map(plans.map((plan) => [plan.key, { en: plan.name?.en ?? plan.key, fr: plan.name?.fr ?? plan.name?.en ?? plan.key }])),
    moduleNames: new Map(modules.map((module) => [module.key, { en: module.name?.en ?? module.key, fr: module.name?.fr ?? module.name?.en ?? module.key }])),
  };
}

/** Licences of live companies, the trial plan excluded. */
async function liveSubscriptions(): Promise<SubscriptionRow[]> {
  const liveCompanyIds = await Company.find({ deletedAt: null }).distinct("_id");
  return CompanySubscription.find({ companyId: { $in: liveCompanyIds }, planKey: { $ne: TRIAL_PLAN_KEY } })
    .select("companyId planKey billingCycle status addons cancelledAt")
    .lean<SubscriptionRow[]>();
}

async function revenueNow() {
  const [subscriptions, prices] = await Promise.all([liveSubscriptions(), priceMaps()]);
  const revenueStatuses = new Set<string>(REVENUE_STATUSES);
  let mrrCents = 0;
  let paying = 0;
  const byPlan = new Map<string, { count: number; mrrCents: number }>();
  const byModule = new Map<string, { count: number; mrrCents: number }>();
  for (const subscription of subscriptions) {
    if (!revenueStatuses.has(subscription.status)) continue;
    const revenue = subscriptionRevenue(subscription, prices.plans, prices.modules);
    if (revenue.totalCents <= 0) continue;
    paying += 1;
    mrrCents += revenue.totalCents;
    const planKey = subscription.planKey ?? "none";
    const planRow = byPlan.get(planKey) ?? { count: 0, mrrCents: 0 };
    planRow.count += 1;
    planRow.mrrCents += revenue.planCents;
    byPlan.set(planKey, planRow);
    for (const addon of revenue.addons) {
      const moduleRow = byModule.get(addon.moduleKey) ?? { count: 0, mrrCents: 0 };
      moduleRow.count += 1;
      moduleRow.mrrCents += addon.cents;
      byModule.set(addon.moduleKey, moduleRow);
    }
  }
  return { subscriptions, prices, mrrCents, paying, byPlan, byModule };
}

async function trialCounts(now: Date) {
  const soon = new Date(now.getTime() + 7 * DAY_MS);
  const [active, endingSoon, expired, converted] = await Promise.all([
    Company.countDocuments({ deletedAt: null, "trial.status": "active", "trial.endsAt": { $gt: now } }),
    Company.countDocuments({ deletedAt: null, "trial.status": "active", "trial.endsAt": { $gt: now, $lte: soon } }),
    Company.countDocuments({ $or: [{ "trial.status": "expired" }, { "trial.status": "active", "trial.endsAt": { $lte: now } }] }),
    Company.countDocuments({ "trial.status": "converted" }),
  ]);
  return { active, endingSoon, expired, converted, conversionRate: percent(converted, converted + expired) };
}

/** Writes (or refreshes) today's snapshot; called once a day by the trial pass. */
export async function recordDailyMetricSnapshot(now: Date = new Date()): Promise<void> {
  await ConnectDb();
  const [{ mrrCents, paying }, trials, companies] = await Promise.all([revenueNow(), trialCounts(now), Company.countDocuments({ deletedAt: null })]);
  await PlatformMetricSnapshot.updateOne(
    { day: businessToday(now) },
    { $set: { mrrCents, payingCompanies: paying, activeTrials: trials.active, companies } },
    { upsert: true }
  );
}

function lastPeriods(now: Date, count: number): string[] {
  const periods: string[] = [];
  const [year, month] = usagePeriod(now).split("-").map(Number);
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    periods.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return periods;
}

export type CommercialDashboard = Awaited<ReturnType<typeof getCommercialDashboard>>;

export async function getCommercialDashboard(now: Date = new Date()) {
  await ConnectDb();
  const since30 = new Date(now.getTime() - 30 * DAY_MS);
  const since365 = new Date(now.getTime() - 365 * DAY_MS);
  const period = usagePeriod(now);
  const periods = lastPeriods(now, 12);
  const previousPeriod = periods[periods.length - 2];

  const [revenue, trials, registrationsByStatus, registrations30, signupsByMonth, snapshots, consumptionRows, consumptionTop, storageRows, subscriptionRequests, endingTrials] = await Promise.all([
    revenueNow(),
    trialCounts(now),
    CompanyRegistration.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    CompanyRegistration.countDocuments({ createdAt: { $gte: since30 }, status: { $ne: "pending_verification" } }),
    Company.aggregate<{ _id: { month: string; source: string | null }; count: number }>([
      { $match: { createdAt: { $gte: since365 } } },
      { $group: { _id: { month: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "Europe/Luxembourg" } }, source: "$signupSource" }, count: { $sum: 1 } } },
    ]),
    PlatformMetricSnapshot.find({ day: { $gte: businessToday(since365) } }).sort({ day: 1 }).select("day mrrCents payingCompanies activeTrials companies -_id").lean<Array<{ day: string; mrrCents: number; payingCompanies: number; activeTrials: number; companies: number }>>(),
    UsageCounter.aggregate<{ _id: { period: string; metric: ConsumptionMetric }; count: number }>([
      { $match: { period: { $in: periods } } },
      { $group: { _id: { period: "$period", metric: "$metric" }, count: { $sum: "$count" } } },
    ]),
    UsageCounter.aggregate<{ _id: mongoose.Types.ObjectId; aiCalls: number; ocrAnalyses: number; documents: number; emails: number; aiTenderImports: number }>([
      { $match: { period } },
      {
        $group: {
          _id: "$companyId",
          aiCalls: { $sum: { $cond: [{ $eq: ["$metric", "aiCalls"] }, "$count", 0] } },
          ocrAnalyses: { $sum: { $cond: [{ $eq: ["$metric", "ocrAnalyses"] }, "$count", 0] } },
          documents: { $sum: { $cond: [{ $eq: ["$metric", "documents"] }, "$count", 0] } },
          emails: { $sum: { $cond: [{ $eq: ["$metric", "emails"] }, "$count", 0] } },
          aiTenderImports: { $sum: { $cond: [{ $eq: ["$metric", "aiTenderImports"] }, "$count", 0] } },
        },
      },
      { $sort: { aiCalls: -1, ocrAnalyses: -1, documents: -1 } },
      { $limit: 10 },
    ]),
    // Storage is a running total per company: its latest period row.
    CompanyUsage.aggregate<{ _id: null; bytes: number }>([
      { $sort: { period: -1 } },
      { $group: { _id: "$companyId", bytes: { $first: "$storageBytes" } } },
      { $group: { _id: null, bytes: { $sum: "$bytes" } } },
    ]),
    AuditLog.find({ action: "subscription_requested", performedAt: { $gte: new Date(now.getTime() - 90 * DAY_MS) } })
      .sort({ performedAt: -1 })
      .limit(20)
      .select("companyId newValue performedAt performedBy")
      .lean<Array<{ companyId?: mongoose.Types.ObjectId; newValue?: Record<string, unknown>; performedAt?: Date }>>(),
    Company.find({ deletedAt: null, "trial.status": "active", "trial.endsAt": { $gt: now, $lte: new Date(now.getTime() + 7 * DAY_MS) } })
      .sort({ "trial.endsAt": 1 })
      .limit(20)
      .select("_id name trial.endsAt")
      .lean<Array<{ _id: mongoose.Types.ObjectId; name?: string; trial?: { endsAt?: Date } }>>(),
  ]);

  const companyIds = [...new Set([...consumptionTop.map((row) => String(row._id)), ...subscriptionRequests.map((row) => String(row.companyId ?? ""))].filter(Boolean))];
  const names = new Map(
    (await Company.find({ _id: { $in: companyIds.map((id) => new mongoose.Types.ObjectId(id)) } }).select("_id name").lean<Array<{ _id: mongoose.Types.ObjectId; name?: string }>>()).map((row) => [String(row._id), row.name ?? ""])
  );

  const subscriptions = revenue.subscriptions;
  const pastDue = subscriptions.filter((row) => row.status === "past_due" || row.status === "grace").length;
  const cancelledTotal = subscriptions.filter((row) => row.status === "cancelled").length;
  const cancelled30 = subscriptions.filter((row) => row.cancelledAt && new Date(row.cancelledAt).getTime() >= since30.getTime()).length;

  const consumption = Object.fromEntries(CONSUMPTION_METRICS.map((metric) => [metric, { current: 0, previous: 0 }])) as Record<ConsumptionMetric, { current: number; previous: number }>;
  const consumptionByMonth = periods.map((entry) => ({ period: entry, ...Object.fromEntries(CONSUMPTION_METRICS.map((metric) => [metric, 0])) })) as Array<{ period: string } & Record<ConsumptionMetric, number>>;
  for (const row of consumptionRows) {
    const month = consumptionByMonth.find((entry) => entry.period === row._id.period);
    if (month) month[row._id.metric] = row.count;
    if (row._id.period === period) consumption[row._id.metric].current = row.count;
    if (row._id.period === previousPeriod) consumption[row._id.metric].previous = row.count;
  }

  const registrationStatus = Object.fromEntries(registrationsByStatus.map((row) => [row._id, row.count])) as Record<string, number>;
  const signupMonths = lastPeriods(now, 12).map((month) => {
    const rows = signupsByMonth.filter((row) => row._id.month === month);
    return {
      period: month,
      selfService: rows.filter((row) => row._id.source === "self_service").reduce((sum, row) => sum + row.count, 0),
      admin: rows.filter((row) => row._id.source !== "self_service").reduce((sum, row) => sum + row.count, 0),
    };
  });

  return {
    generatedAt: now.toISOString(),
    estimated: true,
    registrations: {
      last30Days: registrations30,
      pendingApproval: registrationStatus.pending_approval ?? 0,
      pendingVerification: registrationStatus.pending_verification ?? 0,
      approved: registrationStatus.approved ?? 0,
      rejected: registrationStatus.rejected ?? 0,
      byMonth: signupMonths,
    },
    trials: { ...trials, ending: endingTrials.map((row) => ({ companyId: String(row._id), name: row.name ?? "", endsAt: row.trial?.endsAt ? new Date(row.trial.endsAt).toISOString() : null })) },
    revenue: {
      mrrCents: revenue.mrrCents,
      arrCents: revenue.mrrCents * 12,
      payingCompanies: revenue.paying,
      averageRevenueCents: revenue.paying ? Math.round(revenue.mrrCents / revenue.paying) : 0,
      byPlan: [...revenue.byPlan.entries()]
        .map(([key, value]) => ({ key, name: revenue.prices.planNames.get(key) ?? { en: key, fr: key }, ...value }))
        .sort((a, b) => b.mrrCents - a.mrrCents),
      byModule: [...revenue.byModule.entries()]
        .map(([key, value]) => ({ key, name: revenue.prices.moduleNames.get(key) ?? { en: key, fr: key }, ...value }))
        .sort((a, b) => b.mrrCents - a.mrrCents),
      evolution: snapshots,
    },
    licences: {
      pastDue,
      cancelled: cancelledTotal,
      cancelledLast30Days: cancelled30,
      churnRate30Days: percent(cancelled30, revenue.paying + cancelled30),
    },
    consumption: {
      period,
      totals: consumption,
      byMonth: consumptionByMonth,
      storageGb: Math.round(((storageRows[0]?.bytes ?? 0) / GB) * 100) / 100,
      topCompanies: consumptionTop.map((row) => ({ companyId: String(row._id), name: names.get(String(row._id)) ?? "", aiCalls: row.aiCalls, ocrAnalyses: row.ocrAnalyses, documents: row.documents, emails: row.emails, aiTenderImports: row.aiTenderImports })),
    },
    subscriptionRequests: subscriptionRequests.map((row) => ({
      companyId: row.companyId ? String(row.companyId) : null,
      companyName: row.companyId ? (names.get(String(row.companyId)) ?? "") : "",
      planKey: typeof row.newValue?.planKey === "string" ? row.newValue.planKey : null,
      billingCycle: typeof row.newValue?.billingCycle === "string" ? row.newValue.billingCycle : null,
      message: typeof row.newValue?.message === "string" ? row.newValue.message : null,
      requestedBy: typeof row.newValue?.requestedByName === "string" ? row.newValue.requestedByName : null,
      requestedAt: row.performedAt ? new Date(row.performedAt).toISOString() : null,
    })),
  };
}
