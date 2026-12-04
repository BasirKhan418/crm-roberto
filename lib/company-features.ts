/**
 * Company feature flags (00-GROUND-RULES §4.2). M09/B2: getCompanyFeatureFlags and requireCompanyFeature delegate to
 * the entitlements (lib/modules/entitlements.ts) with the SAME return shapes: the featureFlags map is the resolved
 * one (a company without a CompanySubscription resolves to its legacy Company.featureFlags exactly, M09-D4), and
 * `status` stays the Company.status-based value ("suspended" also when the subscription is suspended).
 */
import mongoose from "mongoose";

export {
  COMPANY_FEATURE_KEYS,
  DEFAULT_COMPANY_FEATURE_FLAGS,
  normalizeCompanyFeatureFlags,
  type CompanyFeatureFlags,
  type CompanyFeatureKey,
} from "@/lib/company-feature-keys";
import type { CompanyFeatureKey } from "@/lib/company-feature-keys";
import { featureFlagsIgnoringSuspension, getCompanyEntitlementContext } from "@/lib/modules/entitlements";

function validCompanyId(value?: string | null): string | null {
  if (!value || !mongoose.Types.ObjectId.isValid(value)) {
    return null;
  }
  return /^[a-f0-9]{24}$/i.test(String(value)) ? String(value) : String(new mongoose.Types.ObjectId(value));
}

export async function getCompanyFeatureFlags(companyId?: string | null) {
  const id = validCompanyId(companyId);
  if (!id) {
    return { success: false as const, message: "Invalid company context" };
  }

  const context = await getCompanyEntitlementContext(id);
  if (!context) {
    return { success: false as const, message: "Company not found" };
  }

  const companyStatus = context.inputs.company?.status || "active";
  return {
    success: true as const,
    featureFlags: featureFlagsIgnoringSuspension(context),
    status: context.entitlements.suspended && companyStatus === "active" ? "suspended" : companyStatus,
  };
}

export async function requireCompanyFeature(companyId: string | null | undefined, feature: CompanyFeatureKey) {
  const result = await getCompanyFeatureFlags(companyId);
  if (!result.success) {
    return { success: false as const, message: result.message, status: 400 };
  }

  if (result.status !== "active") {
    return { success: false as const, message: "Company suspended", status: 403 };
  }

  if (!result.featureFlags[feature]) {
    return { success: false as const, message: "Feature disabled", status: 403 };
  }

  return { success: true as const, featureFlags: result.featureFlags };
}
