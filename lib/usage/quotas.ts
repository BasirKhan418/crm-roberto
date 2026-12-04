/**
 * M06/B7 core (built before Wave 1, M06-D9): company usage and quotas.
 *
 * - Limits come from Company.quotas with defaults (lib/media/constants.ts DEFAULT_COMPANY_QUOTAS) until M09
 *   entitlements override them. A limit of 0 means the option is OFF, even when its feature flag is on.
 * - Usage lives in CompanyUsage, one document per company per Luxembourg month ("YYYY-MM"). storageBytes is the
 *   company's running total: the first write of a new period copies the latest earlier period's value forward.
 * - consumeQuota() is atomic (conditional $inc): two concurrent uploads can never both pass the last free bytes.
 *   Allowed when used + increment ≤ limit. Exceeding → QuotaExceededError → HTTP 402 via quotaExceededResponse().
 * - recordUsage() is an unconditional $inc (decrements on hard purge, actual transcription seconds, …).
 */
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanyUsage from "@/db/models/CompanyUsage";
import { businessToday } from "@/lib/calendar/view";
import { createI18nKey } from "@/lib/i18n/messages";
import { DEFAULT_COMPANY_QUOTAS, type CompanyQuotas } from "@/lib/media/constants";
import { getCompanyEntitlements } from "@/lib/modules/entitlements";

export const USAGE_METRICS = ["storageBytes", "voiceSeconds", "videoBytes", "transcriptionSeconds"] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];

export type CompanyUsageView = { period: string; storageBytes: number; voiceSeconds: number; videoBytes: number; transcriptionSeconds: number };

const GB = 1024 * 1024 * 1024;

export class QuotaExceededError extends Error {
  readonly metric: UsageMetric;
  readonly quota: number;
  readonly used: number;
  constructor(params: { metric: UsageMetric; quota: number; used: number }) {
    super(`Quota exceeded: ${params.metric}`);
    this.name = "QuotaExceededError";
    this.metric = params.metric;
    this.quota = params.quota;
    this.used = params.used;
  }
}

/** Luxembourg month of an instant, "YYYY-MM". */
export function usagePeriod(now: Date = new Date()): string {
  return businessToday(now).slice(0, 7);
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Company.quotas merged over the defaults (invalid / missing values → default). Pure. */
export function normalizeQuotas(raw: Partial<Record<keyof CompanyQuotas, unknown>> | null | undefined): CompanyQuotas {
  return {
    storageGb: nonNegative(raw?.storageGb, DEFAULT_COMPANY_QUOTAS.storageGb),
    voiceMinutesPerMonth: nonNegative(raw?.voiceMinutesPerMonth, DEFAULT_COMPANY_QUOTAS.voiceMinutesPerMonth),
    videoGbPerMonth: nonNegative(raw?.videoGbPerMonth, DEFAULT_COMPANY_QUOTAS.videoGbPerMonth),
    transcriptionMinutesPerMonth: nonNegative(raw?.transcriptionMinutesPerMonth, DEFAULT_COMPANY_QUOTAS.transcriptionMinutesPerMonth),
  };
}

/** The limit of a metric in its own unit (bytes or seconds). Pure. */
export function metricLimit(quotas: CompanyQuotas, metric: UsageMetric): number {
  switch (metric) {
    case "storageBytes":
      return Math.floor(quotas.storageGb * GB);
    case "voiceSeconds":
      return Math.floor(quotas.voiceMinutesPerMonth * 60);
    case "videoBytes":
      return Math.floor(quotas.videoGbPerMonth * GB);
    case "transcriptionSeconds":
      return Math.floor(quotas.transcriptionMinutesPerMonth * 60);
  }
}

/** Pure quota rule: 0 = off; otherwise allowed while used + increment ≤ limit. A non-positive increment is allowed. */
export function isWithinQuota(params: { limit: number; used: number; increment: number }): boolean {
  if (params.increment <= 0) return true;
  if (params.limit <= 0) return false;
  return params.used + params.increment <= params.limit;
}

const oid = (value: string | mongoose.Types.ObjectId) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));

/**
 * M09-D11: the storage limit is min(Company.quotas.storageGb (M06 Super Admin quota), entitlements.limits.storageGb
 * (plan + extra + add-ons; null = unlimited)). Over the limit keeps the M06 402 usage.quotaExceeded contract.
 * Pure.
 */
export function applyEntitlementStorageLimit(quotas: CompanyQuotas, entitlementStorageGb: number | null | undefined): CompanyQuotas {
  if (typeof entitlementStorageGb !== "number" || !Number.isFinite(entitlementStorageGb) || entitlementStorageGb < 0) return quotas;
  return { ...quotas, storageGb: Math.min(quotas.storageGb, entitlementStorageGb) };
}

export async function getCompanyQuotas(companyId: string | mongoose.Types.ObjectId): Promise<CompanyQuotas> {
  await ConnectDb();
  const [company, entitlements] = await Promise.all([
    Company.findOne({ _id: oid(companyId) }).select("quotas").lean<{ quotas?: Partial<CompanyQuotas> } | null>(),
    getCompanyEntitlements(oid(companyId)),
  ]);
  return applyEntitlementStorageLimit(normalizeQuotas(company?.quotas ?? null), entitlements?.limits.storageGb);
}

/** Creates the period's document if missing, carrying storageBytes forward from the latest earlier period. */
async function ensurePeriod(companyId: mongoose.Types.ObjectId, period: string): Promise<void> {
  const exists = await CompanyUsage.exists({ companyId, period });
  if (exists) return;
  const previous = await CompanyUsage.findOne({ companyId, period: { $lt: period } })
    .sort({ period: -1 })
    .select("storageBytes")
    .lean<{ storageBytes?: number } | null>();
  try {
    await CompanyUsage.updateOne(
      { companyId, period },
      { $setOnInsert: { companyId, period, storageBytes: previous?.storageBytes ?? 0, voiceSeconds: 0, videoBytes: 0, transcriptionSeconds: 0 } },
      { upsert: true }
    );
  } catch (error) {
    // Two first writes of the same period: the unique {companyId, period} index keeps one; the other is a no-op.
    if ((error as { code?: unknown })?.code !== 11000) throw error;
  }
}

function view(row: Partial<CompanyUsageView> | null, period: string): CompanyUsageView {
  return {
    period,
    storageBytes: row?.storageBytes ?? 0,
    voiceSeconds: row?.voiceSeconds ?? 0,
    videoBytes: row?.videoBytes ?? 0,
    transcriptionSeconds: row?.transcriptionSeconds ?? 0,
  };
}

/** Usage of a period (read-only; a missing period shows the carried-forward storage and 0 for the monthly metrics). */
export async function getUsage(companyId: string | mongoose.Types.ObjectId, period: string = usagePeriod()): Promise<CompanyUsageView> {
  await ConnectDb();
  const id = oid(companyId);
  const row = await CompanyUsage.findOne({ companyId: id, period }).lean<Partial<CompanyUsageView> | null>();
  if (row) return view(row, period);
  const previous = await CompanyUsage.findOne({ companyId: id, period: { $lt: period } }).sort({ period: -1 }).select("storageBytes").lean<{ storageBytes?: number } | null>();
  return view({ storageBytes: previous?.storageBytes ?? 0 }, period);
}

/** Throws QuotaExceededError when `increment` would exceed the limit (non-atomic check; prefer consumeQuota). */
export async function assertQuota(params: { companyId: string | mongoose.Types.ObjectId; metric: UsageMetric; increment: number; now?: Date }): Promise<void> {
  const [quotas, usage] = await Promise.all([getCompanyQuotas(params.companyId), getUsage(params.companyId, usagePeriod(params.now))]);
  const limit = metricLimit(quotas, params.metric);
  if (!isWithinQuota({ limit, used: usage[params.metric], increment: params.increment })) {
    throw new QuotaExceededError({ metric: params.metric, quota: limit, used: usage[params.metric] });
  }
}

/** Atomic check-and-add: increments `metric` only if used + increment ≤ limit, else throws QuotaExceededError. */
export async function consumeQuota(params: { companyId: string | mongoose.Types.ObjectId; metric: UsageMetric; increment: number; now?: Date }): Promise<CompanyUsageView> {
  if (!Number.isFinite(params.increment) || params.increment < 0) throw new Error("consumeQuota needs a non-negative increment");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const period = usagePeriod(params.now);
  const limit = metricLimit(await getCompanyQuotas(companyId), params.metric);
  await ensurePeriod(companyId, period);
  if (params.increment === 0) return getUsage(companyId, period);
  if (limit <= 0) throw new QuotaExceededError({ metric: params.metric, quota: limit, used: (await getUsage(companyId, period))[params.metric] });
  const updated = await CompanyUsage.findOneAndUpdate(
    { companyId, period, [params.metric]: { $lte: limit - params.increment } },
    { $inc: { [params.metric]: params.increment } },
    { returnDocument: "after" }
  ).lean<Partial<CompanyUsageView> | null>();
  if (!updated) {
    const usage = await getUsage(companyId, period);
    throw new QuotaExceededError({ metric: params.metric, quota: limit, used: usage[params.metric] });
  }
  return view(updated, period);
}

/** Unconditional $inc (may be negative, e.g. a hard purge frees storage); never below 0 for storage. */
export async function recordUsage(params: { companyId: string | mongoose.Types.ObjectId; metric: UsageMetric; increment: number; now?: Date }): Promise<CompanyUsageView> {
  if (!Number.isFinite(params.increment)) throw new Error("recordUsage needs a finite increment");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const period = usagePeriod(params.now);
  await ensurePeriod(companyId, period);
  const updated = await CompanyUsage.findOneAndUpdate({ companyId, period }, { $inc: { [params.metric]: params.increment } }, { returnDocument: "after" }).lean<Partial<CompanyUsageView> | null>();
  if (updated && (updated[params.metric] ?? 0) < 0) {
    await CompanyUsage.updateOne({ companyId, period, [params.metric]: { $lt: 0 } }, { $set: { [params.metric]: 0 } });
    return view({ ...updated, [params.metric]: 0 }, period);
  }
  return view(updated, period);
}

/** HTTP 402 body of a quota failure (M06 §4.3). */
export function quotaExceededResponse(error: QuotaExceededError): NextResponse {
  return NextResponse.json({ success: false, message: createI18nKey("usage.quotaExceeded"), metric: error.metric, quota: error.quota, used: error.used }, { status: 402 });
}
