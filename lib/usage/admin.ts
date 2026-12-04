/**
 * M06/B7: Super Admin view + edit of a company's quotas and paid chat options, and the company's own read-only usage
 * card (/api/settings/usage). Quotas are additive fields on Company (M06 §4.3); M09 entitlements replace the source later.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import { recordAuditLog } from "@/db/repository/audit";
import { normalizeCompanyFeatureFlags, type CompanyFeatureFlags } from "@/lib/company-features";
import type { CompanyQuotas } from "@/lib/media/constants";
import { applyLegacyFlagOverrides } from "@/db/repository/legacy-flag-overrides";
import { configuredFeatureFlags, loadEntitlementInputs } from "@/lib/modules/entitlements";
import { resolveEntitlements } from "@/lib/modules/resolve-entitlements";
import {
  applyEntitlementStorageLimit,
  getUsage,
  metricLimit,
  normalizeQuotas,
  usagePeriod,
  USAGE_METRICS,
  type CompanyUsageView,
  type UsageMetric,
} from "@/lib/usage/quotas";
import type { UpdateCompanyQuotasInput } from "@/validators/usage.schema";

export const PAID_OPTION_KEYS = ["voiceMessages", "videoMessages", "aiTranscription"] as const;
export type PaidOptions = Pick<CompanyFeatureFlags, (typeof PAID_OPTION_KEYS)[number]>;

export type CompanyQuotaOverview = {
  companyId: string;
  period: string;
  quotas: CompanyQuotas;
  /** Limits in the counters' units (bytes / seconds); 0 = the option is off. */
  limits: Record<UsageMetric, number>;
  usage: CompanyUsageView;
  paidOptions: PaidOptions;
};

type CompanyRow = { _id: mongoose.Types.ObjectId; quotas?: Partial<CompanyQuotas> | null; featureFlags?: Partial<CompanyFeatureFlags> | null };

const isId = (value: string) => /^[a-f\d]{24}$/i.test(value);

function paidOptionsOf(flags: Partial<CompanyFeatureFlags> | null | undefined): PaidOptions {
  const normalized = normalizeCompanyFeatureFlags(flags ?? null);
  return { voiceMessages: normalized.voiceMessages, videoMessages: normalized.videoMessages, aiTranscription: normalized.aiTranscription };
}

/**
 * M09-D1 / D11: paid options = the configured (resolved) flags (legacy flags for a company without a subscription);
 * `quotas` stays the Super Admin's M06 quota (what PATCH edits) and `limits.storageBytes` is the effective limit
 * min(quota, plan storage) the uploads enforce.
 */
async function overviewOf(row: CompanyRow, now: Date): Promise<CompanyQuotaOverview> {
  const quotas = normalizeQuotas(row.quotas ?? null);
  const period = usagePeriod(now);
  const [usage, inputs] = await Promise.all([getUsage(row._id, period), loadEntitlementInputs(row._id, now)]);
  const resolved = inputs ? resolveEntitlements(inputs) : null;
  const effective = applyEntitlementStorageLimit(quotas, resolved?.limits.storageGb);
  const limits = Object.fromEntries(USAGE_METRICS.map((metric) => [metric, metricLimit(effective, metric)])) as Record<UsageMetric, number>;
  const configured = inputs ? configuredFeatureFlags(inputs) : null;
  return { companyId: String(row._id), period, quotas, limits, usage, paidOptions: paidOptionsOf(configured ?? row.featureFlags) };
}

export async function getCompanyQuotaOverview(companyId: string, now: Date = new Date()): Promise<CompanyQuotaOverview | null> {
  if (!isId(companyId)) return null;
  await ConnectDb();
  const row = await Company.findOne({ _id: new mongoose.Types.ObjectId(companyId), deletedAt: null }).select("_id quotas featureFlags").lean<CompanyRow | null>();
  return row ? overviewOf(row, now) : null;
}

/**
 * Sets only the given quota keys and paid-option flags (other flags untouched, so a stored null aiTenderImport keeps
 * following construction). Audited with old → new values.
 */
export async function updateCompanyQuotas(params: {
  companyId: string;
  input: UpdateCompanyQuotasInput;
  performedBy: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<CompanyQuotaOverview | null> {
  if (!isId(params.companyId)) return null;
  await ConnectDb();
  const _id = new mongoose.Types.ObjectId(params.companyId);
  const before = await Company.findOne({ _id, deletedAt: null }).select("_id quotas featureFlags").lean<CompanyRow | null>();
  if (!before) return null;

  const set: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params.input.quotas ?? {})) set[`quotas.${key}`] = value;
  const flags = params.input.featureFlags ?? {};
  if (Object.keys(flags).length > 0) {
    // Never $set "featureFlags.x" into a null/missing object (M05-D41): initialise it first.
    if (!before.featureFlags || typeof before.featureFlags !== "object") await Company.updateOne({ _id, featureFlags: { $not: { $type: "object" } } }, { $set: { featureFlags: {} } });
    for (const [key, value] of Object.entries(flags)) set[`featureFlags.${key}`] = value;
  }
  if (!before.quotas || typeof before.quotas !== "object") await Company.updateOne({ _id, quotas: { $not: { $type: "object" } } }, { $set: { quotas: {} } });

  const after = await Company.findOneAndUpdate({ _id, deletedAt: null }, { $set: set }, { returnDocument: "after" }).select("_id quotas featureFlags").lean<CompanyRow | null>();
  if (!after) return null;
  // M09-D1: with a subscription, the submitted paid options become overrides (Company.featureFlags written as before).
  if (Object.keys(flags).length > 0) await applyLegacyFlagOverrides({ companyId: params.companyId, flags, performedBy: params.performedBy, now: params.now });

  await recordAuditLog({
    entityType: "user",
    entityId: params.companyId,
    companyId: params.companyId,
    action: "updated",
    performedBy: params.performedBy,
    fieldName: "company.quotas",
    oldValue: { quotas: normalizeQuotas(before.quotas ?? null), paidOptions: paidOptionsOf(before.featureFlags) },
    newValue: { quotas: normalizeQuotas(after.quotas ?? null), paidOptions: paidOptionsOf(after.featureFlags) },
    ipAddress: params.ipAddress,
    source: "api",
  });
  return overviewOf(after, params.now ?? new Date());
}
