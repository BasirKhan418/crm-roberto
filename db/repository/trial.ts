/**
 * The universal free trial of a company: start, quota ledger, restrictions and the summary the CRM shows.
 *
 * Phases (trialPhase): "none" (never had the trial: no quota, no restriction, no watermark), "active" (quotas and
 * restrictions apply), "expired" (the end date passed: read-only workspace, restrictions still apply), "converted"
 * (a paid plan was given: nothing applies any more; documents of the trial period stay test documents).
 *
 * Quotas count in TrialUsage (one row per counted thing, unique per key) and are read against the PlatformSettings
 * quotas at the time of the check (a Super Admin change applies at once to every running trial).
 */
import mongoose from "mongoose";
import type { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import TrialUsage from "@/db/models/TrialUsage";
import { SYSTEM_ACTOR_ID } from "@/db/repository/admin-commercial-common";
import { recordConsumption } from "@/db/repository/consumption";
import { clearTrialCache, TRIAL_CACHE_MS, trialCache } from "@/db/repository/trial-cache";
import { recordAuditLog } from "@/db/repository/audit";
import { ensurePlatformDefaults, getPlatformSettings, sanitizeTrialModuleKeys } from "@/db/repository/platform-settings";
import { updateSubscription } from "@/db/repository/subscriptions";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { TRIAL_PLAN_KEY, TRIAL_QUOTA_METRICS, isWithinTrialQuota, trialDaysLeft, trialPhase, type TrialPhase, type TrialQuotaMetric } from "@/lib/trial/config";
import { TrialLimitError, trialLimitResponse, trialRestrictedResponse, type TrialFeature } from "@/lib/trial/http";

type IdLike = string | mongoose.Types.ObjectId;
export type { TrialPhase };
export type CompanyTrial = {
  status: "active" | "expired" | "converted";
  startedAt: Date;
  endsAt: Date;
  expiredAt?: Date | null;
  convertedAt?: Date | null;
  retentionEndsAt?: Date | null;
  remindersSent?: number[];
  deletionWarningSentAt?: Date | null;
};

const CACHE_MS = TRIAL_CACHE_MS;
const cache = trialCache;

function oid(value: IdLike): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

export { clearTrialCache };

/** The company's trial (null = never had one). Cached 5 s per process. */
export async function loadCompanyTrial(companyId: IdLike | null | undefined): Promise<CompanyTrial | null> {
  if (!companyId || !mongoose.Types.ObjectId.isValid(String(companyId))) return null;
  const key = String(companyId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.trial;
  await ConnectDb();
  const row = await Company.findOne({ _id: oid(key) }).select("trial").lean<{ trial?: CompanyTrial | null } | null>();
  const trial = row?.trial ?? null;
  cache.set(key, { at: Date.now(), trial });
  return trial;
}

export { trialPhase };

export async function companyTrialPhase(companyId: IdLike | null | undefined, now: Date = new Date()): Promise<TrialPhase> {
  return trialPhase(await loadCompanyTrial(companyId), now);
}

/** A company still subject to the trial rules (running or expired, not converted). */
export function isUnderTrialRules(phase: TrialPhase): boolean {
  return phase === "active" || phase === "expired";
}

export async function trialUsageCount(companyId: IdLike, metric: TrialQuotaMetric): Promise<number> {
  await ConnectDb();
  return TrialUsage.countDocuments({ companyId: oid(companyId), metric });
}

export type TrialQuotaResult = { ok: true } | { ok: false; metric: TrialQuotaMetric; limit: number; used: number };

/**
 * Checks the quota and, when allowed, counts `key` (idempotent: a key already counted is always allowed and not
 * counted twice). Companies outside an active trial are always allowed and nothing is written.
 */
export async function consumeTrialQuota(params: { companyId: IdLike; metric: TrialQuotaMetric; key?: string | null; now?: Date }): Promise<TrialQuotaResult> {
  const phase = await companyTrialPhase(params.companyId, params.now);
  if (phase !== "active") return { ok: true };
  await ConnectDb();
  const companyId = oid(params.companyId);
  const key = params.key ? String(params.key) : new mongoose.Types.ObjectId().toHexString();
  if (params.key && (await TrialUsage.exists({ companyId, metric: params.metric, key }))) return { ok: true };
  const settings = await getPlatformSettings();
  const limit = settings.trial.quotas[params.metric];
  const used = await TrialUsage.countDocuments({ companyId, metric: params.metric });
  if (!isWithinTrialQuota(used, limit)) return { ok: false, metric: params.metric, limit: limit ?? 0, used };
  try {
    await TrialUsage.create({ companyId, metric: params.metric, key });
  } catch (error) {
    if ((error as { code?: number })?.code !== 11000) throw error;
  }
  return { ok: true };
}

/** consumeTrialQuota as a route guard: the 402 to return, or null to go on. */
export async function trialQuotaGate(companyId: IdLike, metric: TrialQuotaMetric, key?: string | null): Promise<NextResponse | null> {
  const result = await consumeTrialQuota({ companyId, metric, key });
  return result.ok ? null : trialLimitResponse(result);
}

/** consumeTrialQuota for services: throws TrialLimitError (the route turns it into the 402 with trialErrorResponse). */
export async function assertTrialQuota(companyId: IdLike, metric: TrialQuotaMetric, key?: string | null): Promise<void> {
  const result = await consumeTrialQuota({ companyId, metric, key });
  if (!result.ok) throw new TrialLimitError(result);
}

/** Pre-check without counting (counted after the record exists, with recordTrialUsage). */
export async function trialQuotaAvailable(companyId: IdLike, metric: TrialQuotaMetric, increment = 1): Promise<TrialQuotaResult> {
  const phase = await companyTrialPhase(companyId);
  if (phase !== "active") return { ok: true };
  const settings = await getPlatformSettings();
  const limit = settings.trial.quotas[metric];
  if (limit === null) return { ok: true };
  const used = await trialUsageCount(companyId, metric);
  return used + increment <= limit ? { ok: true } : { ok: false, metric, limit, used };
}

export async function trialQuotaPrecheck(companyId: IdLike, metric: TrialQuotaMetric, increment = 1): Promise<NextResponse | null> {
  const result = await trialQuotaAvailable(companyId, metric, increment);
  return result.ok ? null : trialLimitResponse(result);
}

/**
 * Creation guard of the repositories (customers, suppliers, quotes, projects, invoices): throws TrialLimitError when
 * an active trial has no room left; the creator then counts the new record with recordTrialUsage(…, its id).
 */
export async function assertTrialCapacity(companyId: IdLike | null | undefined, metric: TrialQuotaMetric, increment = 1): Promise<void> {
  if (!companyId) return;
  const result = await trialQuotaAvailable(companyId, metric, increment);
  if (!result.ok) throw new TrialLimitError(result);
}

/** Counts a thing that already exists (after a pre-check). Never throws. */
export async function recordTrialUsage(companyId: IdLike | null | undefined, metric: TrialQuotaMetric, key: string): Promise<void> {
  try {
    if (!companyId) return;
    const phase = await companyTrialPhase(companyId);
    if (phase !== "active") return;
    await TrialUsage.create({ companyId: oid(companyId), metric, key: String(key) });
  } catch (error) {
    if ((error as { code?: number })?.code !== 11000) console.error("[trial] usage not recorded", { metric, error });
  }
}

/**
 * Emails sent to customers / suppliers from the CRM (quotes, invoices, orders, reminders, share links…): checked
 * against the trial "emails" quota (one unit per send action, `count` for one email per recipient) and counted in
 * the monthly consumption. Returns the 402 to answer, or null once counted.
 */
export async function trialEmailGate(companyId: IdLike | null | undefined, count = 1): Promise<NextResponse | null> {
  if (!companyId) return null;
  const precheck = await trialQuotaPrecheck(companyId, "emails", count);
  if (precheck) return precheck;
  for (let index = 0; index < count; index += 1) await recordTrialUsage(companyId, "emails", new mongoose.Types.ObjectId().toHexString());
  void recordConsumption(companyId, "emails", count);
  return null;
}

/** Emails pre-check (nothing counted): pair with recordTrialEmails once the send succeeded. */
export async function trialEmailPrecheck(companyId: IdLike | null | undefined, count = 1): Promise<NextResponse | null> {
  if (!companyId) return null;
  return trialQuotaPrecheck(companyId, "emails", count);
}

export async function recordTrialEmails(companyId: IdLike | null | undefined, count = 1): Promise<void> {
  if (!companyId) return;
  for (let index = 0; index < count; index += 1) await recordTrialUsage(companyId, "emails", new mongoose.Types.ObjectId().toHexString());
  void recordConsumption(companyId, "emails", count);
}

/** trialEmailGate for services: throws TrialLimitError. */
export async function assertTrialEmail(companyId: IdLike | null | undefined, count = 1): Promise<void> {
  if (!companyId) return;
  const result = await trialQuotaAvailable(companyId, "emails", count);
  if (!result.ok) throw new TrialLimitError(result);
  for (let index = 0; index < count; index += 1) await recordTrialUsage(companyId, "emails", new mongoose.Types.ObjectId().toHexString());
  void recordConsumption(companyId, "emails", count);
}

/** Before an AI request of a company: throws TrialLimitError when an active trial used all its AI calls. */
export async function assertTrialAiCall(companyId: IdLike | null | undefined): Promise<void> {
  if (!companyId || !mongoose.Types.ObjectId.isValid(String(companyId))) return;
  const result = await trialQuotaAvailable(companyId, "aiCalls");
  if (!result.ok) throw new TrialLimitError(result);
}

/** After an AI request: counted against the trial quota and in the monthly consumption. Never throws. */
export async function recordAiCall(companyId: IdLike | null | undefined): Promise<void> {
  if (!companyId || !mongoose.Types.ObjectId.isValid(String(companyId))) return;
  await recordTrialUsage(companyId, "aiCalls", new mongoose.Types.ObjectId().toHexString());
  void recordConsumption(companyId, "aiCalls");
}

/** Online payments and SMS are blocked while the trial rules apply (each switchable in the settings). */
export async function isTrialFeatureBlocked(companyId: IdLike | null | undefined, feature: TrialFeature): Promise<boolean> {
  const phase = await companyTrialPhase(companyId);
  if (!isUnderTrialRules(phase)) return false;
  const settings = await getPlatformSettings();
  return feature === "onlinePayments" ? settings.trial.blockOnlinePayments : settings.trial.blockSms;
}

export async function trialFeatureGate(companyId: IdLike | null | undefined, feature: TrialFeature): Promise<NextResponse | null> {
  return (await isTrialFeatureBlocked(companyId, feature)) ? trialRestrictedResponse(feature) : null;
}

/**
 * Starts the universal trial: Company.trial, the "trial" licence (status trialing until the end date) and, when an
 * industry template suggests modules, the other trial modules hidden from the menus (still available: the company
 * can show them in Settings → Modules).
 */
export async function startCompanyTrial(params: { companyId: IdLike; industryKey?: string | null; actorAdminId?: string | null; now?: Date }): Promise<CompanyTrial> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const settings = await ensurePlatformDefaults();
  const companyId = oid(params.companyId);
  const endsAt = new Date(now.getTime() + settings.trial.durationDays * 86_400_000);
  const trial: CompanyTrial = { status: "active", startedAt: now, endsAt, expiredAt: null, convertedAt: null, retentionEndsAt: null, remindersSent: [], deletionWarningSentAt: null };
  await Company.updateOne({ _id: companyId }, { $set: { trial } });
  clearTrialCache(companyId);
  const actor = params.actorAdminId && mongoose.Types.ObjectId.isValid(params.actorAdminId) ? params.actorAdminId : SYSTEM_ACTOR_ID;
  await updateSubscription(
    String(companyId),
    { planKey: TRIAL_PLAN_KEY, status: "trialing", billingCycle: "custom", trialEndsAt: endsAt, graceDays: 0 } as never,
    { adminId: actor, now }
  );
  const hidden = await hiddenModulesForIndustry(params.industryKey ?? null, settings.trial.moduleKeys);
  if (hidden.length > 0) {
    await CompanySubscription.updateOne({ companyId }, { $set: { hiddenModuleKeys: hidden } });
    await invalidateEntitlements(companyId);
  }
  await recordAuditLog({
    entityType: "subscription",
    entityId: String(companyId),
    companyId: String(companyId),
    action: "trial_started",
    performedBy: actor,
    fieldName: "trial",
    newValue: { startedAt: now, endsAt, durationDays: settings.trial.durationDays, industryKey: params.industryKey ?? null },
    source: "system",
  }).catch((error) => console.error("[trial] audit failed", error));
  return trial;
}

/** The trial modules the template does not suggest (hidden from menus); none when the template suggests nothing. */
export async function hiddenModulesForIndustry(industryKey: string | null, trialModuleKeys: string[]): Promise<string[]> {
  if (!industryKey) return [];
  const template = await IndustryTemplate.findOne({ key: industryKey, isPublished: true }).select("moduleKeys").lean<{ moduleKeys?: string[] } | null>();
  const suggested = new Set(template?.moduleKeys ?? []);
  if (suggested.size === 0) return [];
  // Keep a module when the template suggests it or something it needs (aiTenderImport needs construction, …).
  const keep = new Set(suggested);
  if (keep.has("construction")) keep.add("businessCenter");
  if (keep.has("aiTenderImport")) {
    keep.add("construction");
    keep.add("businessCenter");
  }
  return sanitizeTrialModuleKeys(trialModuleKeys).filter((key) => !keep.has(key));
}

export type TrialSummary = {
  phase: TrialPhase;
  startedAt: string | null;
  endsAt: string | null;
  daysLeft: number;
  retentionEndsAt: string | null;
  quotas: Array<{ metric: TrialQuotaMetric; used: number; limit: number | null }>;
  restrictions: { onlinePayments: boolean; sms: boolean };
};

export async function getTrialSummary(companyId: IdLike, now: Date = new Date()): Promise<TrialSummary> {
  await ConnectDb();
  const trial = await loadCompanyTrial(companyId);
  const phase = trialPhase(trial, now);
  const settings = await getPlatformSettings();
  let counts = new Map<string, number>();
  if (trial) {
    const rows = await TrialUsage.aggregate<{ _id: string; count: number }>([
      { $match: { companyId: oid(companyId) } },
      { $group: { _id: "$metric", count: { $sum: 1 } } },
    ]);
    counts = new Map(rows.map((row) => [row._id, row.count]));
  }
  const underRules = isUnderTrialRules(phase);
  return {
    phase,
    startedAt: trial?.startedAt ? new Date(trial.startedAt).toISOString() : null,
    endsAt: trial?.endsAt ? new Date(trial.endsAt).toISOString() : null,
    daysLeft: phase === "active" && trial ? trialDaysLeft(trial.endsAt, now) : 0,
    retentionEndsAt: trial?.retentionEndsAt ? new Date(trial.retentionEndsAt).toISOString() : null,
    quotas: TRIAL_QUOTA_METRICS.map((metric) => ({ metric, used: counts.get(metric) ?? 0, limit: settings.trial.quotas[metric] })),
    restrictions: {
      onlinePayments: underRules && settings.trial.blockOnlinePayments,
      sms: underRules && settings.trial.blockSms,
    },
  };
}
