/**
 * M09/B2: entitlements of a company from the DB (single source of truth for module access, M09 §4.5).
 *
 * Lead contract (stable signatures; Wave 1 agent A owns this file and adds the cache + batch loader):
 * - loadEntitlementInputs(companyId)   → the resolver inputs (company, subscription, plan, module definitions), lean
 *                                         and projected; used by the admin preview to resolve a PROPOSED change.
 * - getCompanyEntitlements(companyId)  → resolveEntitlements(inputs) (null = unknown / deleted company).
 * - invalidateEntitlements(companyId?) → bump the company version (no arg = the catalogue version: every company).
 * The pure rules live in lib/modules/resolve-entitlements.ts (lead-owned, 100 % branches).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import type { CompanyFeatureFlags } from "@/lib/company-feature-keys";
import {
  resolveEntitlements,
  type CompanyEntitlements,
  type CompanyInput,
  type ModuleDefinitionInput,
  type PlanInput,
  type ResolveEntitlementsInput,
  type SubscriptionInput,
} from "@/lib/modules/resolve-entitlements";

export type { CompanyEntitlements } from "@/lib/modules/resolve-entitlements";

const SUBSCRIPTION_FIELDS =
  "planKey status addons overrides hiddenModuleKeys extraUsers extraStorageGb trialEndsAt currentPeriodEnd renewalDate graceDays cancelAt";
const DEFINITION_FIELDS = "key category dependsOn visibility allowedCompanyIds isActive quota";

function toObjectId(companyId: string | mongoose.Types.ObjectId): mongoose.Types.ObjectId | null {
  if (companyId instanceof mongoose.Types.ObjectId) return companyId;
  return typeof companyId === "string" && /^[a-f0-9]{24}$/i.test(companyId) ? new mongoose.Types.ObjectId(companyId) : null;
}

/** The resolver inputs of one company (now = the caller's clock). Null when the id is invalid or unknown. */
export async function loadEntitlementInputs(
  companyId: string | mongoose.Types.ObjectId,
  now: Date = new Date()
): Promise<ResolveEntitlementsInput | null> {
  const _id = toObjectId(companyId);
  if (!_id) return null;
  await ConnectDb();
  const [company, subscription, moduleDefinitions] = await Promise.all([
    Company.findOne({ _id })
      .select("status deletedAt featureFlags")
      .lean<{ _id: mongoose.Types.ObjectId; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags> } | null>(),
    CompanySubscription.findOne({ companyId: _id }).select(SUBSCRIPTION_FIELDS).lean<SubscriptionInput | null>(),
    ModuleDefinition.find({}).select(DEFINITION_FIELDS).lean<ModuleDefinitionInput[]>(),
  ]);
  if (!company) return null;
  const plan = subscription?.planKey ? await Plan.findOne({ key: subscription.planKey }).select("key includedModuleKeys limits").lean<PlanInput | null>() : null;
  const companyInput: CompanyInput = { id: String(company._id), status: company.status ?? "active", deletedAt: company.deletedAt ?? null, featureFlags: company.featureFlags ?? null };
  return { company: companyInput, subscription: subscription ?? null, plan: plan ?? null, moduleDefinitions, now };
}

/** Resolved entitlements of a company (uncached in the lead contract; agent A adds the M09 §4.5 cache). */
export async function getCompanyEntitlements(companyId: string | mongoose.Types.ObjectId): Promise<CompanyEntitlements | null> {
  const inputs = await loadEntitlementInputs(companyId);
  return inputs ? resolveEntitlements(inputs) : null;
}

/** Bumps the entitlement version of one company, or of the catalogue (every company) without an argument. */
export async function invalidateEntitlements(companyId?: string | mongoose.Types.ObjectId | null): Promise<void> {
  void companyId; // agent A: versioned cache (ent:ver:<companyId> / ent:ver:catalogue); never throws.
}
