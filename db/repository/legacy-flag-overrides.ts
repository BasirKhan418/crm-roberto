/**
 * M09-D1 (agent A): the pre-M09 Super Admin flag writes (PATCH /api/admin/companies/[id] {featureFlags} and
 * PATCH /api/admin/companies/[id]/quotas {featureFlags}) keep writing Company.featureFlags exactly as before AND,
 * when the company has a CompanySubscription, translate every SUBMITTED key into the subscription:
 * - the override is SET (reason "legacy featureFlags toggle") when the requested value differs from what the
 *   subscription resolves to WITHOUT that key's override;
 * - the override is REMOVED when the requested value equals that resolution;
 * - an existing override with the same value is kept untouched (no churn of seeded / Super Admin reasons).
 * "Resolves to" = configuredFeatureFlags (the licence configuration without suspension / expiry; a module blocked
 * only by a dependency shows its own setting), the same view the admin GETs return. History entry + invalidate.
 *
 * Also the materialisation shared by the B3 migration and the company module settings (B5):
 * legacySubscriptionOverrides(featureFlags) → one explicit override per COMPANY_FEATURE_KEYS entry, so a subscription
 * with planKey null resolves to the legacy flags.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import { COMPANY_FEATURE_KEYS, normalizeCompanyFeatureFlags, type CompanyFeatureFlags, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import { configuredFeatureFlags, invalidateEntitlements, loadEntitlementInputs } from "@/lib/modules/entitlements";
import type { ModuleDefinitionInput, PlanInput, SubscriptionInput } from "@/lib/modules/resolve-entitlements";

export const LEGACY_TOGGLE_REASON = "legacy featureFlags toggle";
export const MIGRATED_REASON = "migrated from featureFlags";

type OverrideRow = { moduleKey: string; enabled: boolean; reason?: string; setBy?: mongoose.Types.ObjectId | null; setAt?: Date };

const oidOrNull = (value: string | null | undefined) => (value && /^[a-f0-9]{24}$/i.test(value) ? new mongoose.Types.ObjectId(value) : null);

/** One explicit override per feature key, equal to the legacy (normalized) flags. */
export function legacySubscriptionOverrides(
  featureFlags: Partial<CompanyFeatureFlags> | null | undefined,
  params: { reason: string; setBy?: mongoose.Types.ObjectId | null; setAt: Date }
): OverrideRow[] {
  const flags = normalizeCompanyFeatureFlags(featureFlags ?? null);
  return COMPANY_FEATURE_KEYS.map((moduleKey) => ({ moduleKey, enabled: flags[moduleKey], reason: params.reason, setBy: params.setBy ?? null, setAt: params.setAt }));
}

const sameOverrides = (a: OverrideRow[], b: OverrideRow[]) =>
  a.length === b.length && a.every((row, index) => row.moduleKey === b[index].moduleKey && row.enabled === b[index].enabled && row.reason === b[index].reason);

/**
 * M09-D1: translate submitted legacy flags into subscription overrides. No-op (returns false) for a company without
 * a subscription (legacy mode: Company.featureFlags is the source). Never throws on a missing company.
 */
export async function applyLegacyFlagOverrides(params: {
  companyId: string;
  flags: Partial<Record<CompanyFeatureKey, boolean>>;
  performedBy: string;
  now?: Date;
}): Promise<boolean> {
  const companyId = oidOrNull(params.companyId);
  if (!companyId) return false;
  const submitted = (Object.entries(params.flags) as Array<[CompanyFeatureKey, boolean | undefined]>).filter(
    (entry): entry is [CompanyFeatureKey, boolean] => typeof entry[1] === "boolean" && (COMPANY_FEATURE_KEYS as readonly string[]).includes(entry[0])
  );
  if (submitted.length === 0) return false;
  await ConnectDb();
  const now = params.now ?? new Date();
  const inputs = await loadEntitlementInputs(companyId, now);
  if (!inputs?.subscription) return false;
  const current = await CompanySubscription.findOne({ companyId }).select("overrides").lean<{ overrides?: OverrideRow[] } | null>();
  if (!current) return false;

  const before: OverrideRow[] = (current.overrides ?? []).map((row) => ({ ...row }));
  let overrides: OverrideRow[] = before.map((row) => ({ ...row }));
  const setBy = oidOrNull(params.performedBy);
  for (const [key, requested] of submitted) {
    const without = overrides.filter((row) => row.moduleKey !== key);
    const subscription: SubscriptionInput = { ...inputs.subscription, overrides: without };
    const base = configuredFeatureFlags({ ...inputs, subscription })?.[key];
    const existing = overrides.find((row) => row.moduleKey === key);
    if (requested === base) {
      overrides = without;
    } else if (!existing || existing.enabled !== requested) {
      overrides = [...without, { moduleKey: key, enabled: requested, reason: LEGACY_TOGGLE_REASON, setBy, setAt: now }];
    }
  }
  if (sameOverrides(before, overrides)) return false;

  await CompanySubscription.updateOne(
    { companyId },
    {
      $set: { overrides },
      $push: {
        history: {
          at: now,
          by: setBy,
          action: "legacy_feature_flags",
          from: before.map(({ moduleKey, enabled }) => ({ moduleKey, enabled })),
          to: overrides.map(({ moduleKey, enabled }) => ({ moduleKey, enabled })),
        },
      },
    }
  );
  await invalidateEntitlements(companyId);
  return true;
}

/** M09-D1: the configured (admin-facing) flags of one company; null when unknown. */
export async function adminFeatureFlagsOf(companyId: string | mongoose.Types.ObjectId): Promise<CompanyFeatureFlags | null> {
  const inputs = await loadEntitlementInputs(companyId);
  return inputs ? configuredFeatureFlags(inputs) : null;
}

/** M09-D1: configured flags of many companies (admin list): 3 queries + definitions, whatever the page size. */
export async function adminFeatureFlagsOfMany(
  companies: Array<{ _id: mongoose.Types.ObjectId; status?: string; deletedAt?: Date | null; featureFlags?: unknown }>
): Promise<Map<string, CompanyFeatureFlags>> {
  const result = new Map<string, CompanyFeatureFlags>();
  if (companies.length === 0) return result;
  await ConnectDb();
  const ids = companies.map((row) => row._id);
  const [subscriptions, definitions] = await Promise.all([
    CompanySubscription.find({ companyId: { $in: ids } })
      .select("companyId planKey status addons overrides hiddenModuleKeys extraUsers extraStorageGb trialEndsAt currentPeriodEnd renewalDate graceDays cancelAt")
      .lean<Array<SubscriptionInput & { companyId: mongoose.Types.ObjectId }>>(),
    ModuleDefinition.find({}).select("key category dependsOn visibility allowedCompanyIds isActive quota").lean<ModuleDefinitionInput[]>(),
  ]);
  const planKeys = [...new Set(subscriptions.map((row) => row.planKey).filter((key): key is string => Boolean(key)))];
  const plans = planKeys.length > 0 ? await Plan.find({ key: { $in: planKeys } }).select("key includedModuleKeys limits").lean<PlanInput[]>() : [];
  const planByKey = new Map(plans.map((plan) => [plan.key, plan]));
  const subscriptionByCompany = new Map(subscriptions.map((row) => [String(row.companyId), row]));
  const now = new Date();
  for (const company of companies) {
    const id = String(company._id);
    const subscription = subscriptionByCompany.get(id) ?? null;
    const flags = configuredFeatureFlags({
      company: { id, status: company.status ?? "active", deletedAt: company.deletedAt ?? null, featureFlags: (company.featureFlags ?? null) as Partial<CompanyFeatureFlags> | null },
      subscription,
      plan: subscription?.planKey ? planByKey.get(subscription.planKey) ?? null : null,
      moduleDefinitions: definitions,
      now,
    });
    if (flags) result.set(id, flags);
  }
  return result;
}
