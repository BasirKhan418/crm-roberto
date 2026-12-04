import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";

export {
  COMPANY_FEATURE_KEYS,
  DEFAULT_COMPANY_FEATURE_FLAGS,
  normalizeCompanyFeatureFlags,
  type CompanyFeatureFlags,
  type CompanyFeatureKey,
} from "@/lib/company-feature-keys";
import { normalizeCompanyFeatureFlags, type CompanyFeatureFlags, type CompanyFeatureKey } from "@/lib/company-feature-keys";

function objectIdOrNull(value?: string | null) {
  if (!value || !mongoose.Types.ObjectId.isValid(value)) {
    return null;
  }

  return new mongoose.Types.ObjectId(value);
}

export async function getCompanyFeatureFlags(companyId?: string | null) {
  const companyObjectId = objectIdOrNull(companyId);
  if (!companyObjectId) {
    return { success: false as const, message: "Invalid company context" };
  }

  await ConnectDb();
  const company = await Company.findById(companyObjectId)
    .select("featureFlags status deletedAt")
    .lean<{ featureFlags?: Partial<CompanyFeatureFlags>; status?: string; deletedAt?: Date | null } | null>();

  if (!company || company.deletedAt) {
    return { success: false as const, message: "Company not found" };
  }

  return {
    success: true as const,
    featureFlags: normalizeCompanyFeatureFlags(company.featureFlags),
    status: company.status || "active",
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