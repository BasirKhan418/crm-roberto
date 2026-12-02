import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";

export const COMPANY_FEATURE_KEYS = [
  "expenses",
  "tickets",
  "financialDashboard",
  "accountantPortal",
  "exports",
  "advancedRoles",
  "customFields",
  "workflows",
  "businessCenter",
  // M04: construction modules (paid, off by default) and the AI step of tender extraction.
  "construction",
  "aiTenderImport",
  // M06: paid project-chat options (voice notes, video, AI voice-to-text), off by default.
  "voiceMessages",
  "videoMessages",
  "aiTranscription",
] as const;

export type CompanyFeatureKey = (typeof COMPANY_FEATURE_KEYS)[number];

export type CompanyFeatureFlags = Record<CompanyFeatureKey, boolean>;

export const DEFAULT_COMPANY_FEATURE_FLAGS: CompanyFeatureFlags = {
  expenses: true,
  tickets: true,
  financialDashboard: true,
  accountantPortal: true,
  exports: true,
  advancedRoles: false,
  customFields: true,
  workflows: true,
  // M03: default true so existing companies keep every module (00-GROUND-RULES §4.2).
  businessCenter: true,
  // M04 (00-GROUND-RULES §4.2): construction is a paid module, off unless switched on per company;
  // aiTenderImport follows construction when not set explicitly (see normalizeCompanyFeatureFlags).
  construction: false,
  aiTenderImport: false,
  voiceMessages: false,
  videoMessages: false,
  aiTranscription: false,
};

export function normalizeCompanyFeatureFlags(
  flags?: Partial<CompanyFeatureFlags> | null
): CompanyFeatureFlags {
  return {
    expenses: flags?.expenses ?? DEFAULT_COMPANY_FEATURE_FLAGS.expenses,
    tickets: flags?.tickets ?? DEFAULT_COMPANY_FEATURE_FLAGS.tickets,
    financialDashboard: flags?.financialDashboard ?? DEFAULT_COMPANY_FEATURE_FLAGS.financialDashboard,
    accountantPortal: flags?.accountantPortal ?? DEFAULT_COMPANY_FEATURE_FLAGS.accountantPortal,
    exports: flags?.exports ?? DEFAULT_COMPANY_FEATURE_FLAGS.exports,
    advancedRoles: flags?.advancedRoles ?? DEFAULT_COMPANY_FEATURE_FLAGS.advancedRoles,
    customFields: flags?.customFields ?? DEFAULT_COMPANY_FEATURE_FLAGS.customFields,
    workflows: flags?.workflows ?? DEFAULT_COMPANY_FEATURE_FLAGS.workflows,
    businessCenter: flags?.businessCenter ?? DEFAULT_COMPANY_FEATURE_FLAGS.businessCenter,
    construction: flags?.construction ?? DEFAULT_COMPANY_FEATURE_FLAGS.construction,
    aiTenderImport: flags?.aiTenderImport ?? flags?.construction ?? DEFAULT_COMPANY_FEATURE_FLAGS.aiTenderImport,
    voiceMessages: flags?.voiceMessages ?? DEFAULT_COMPANY_FEATURE_FLAGS.voiceMessages,
    videoMessages: flags?.videoMessages ?? DEFAULT_COMPANY_FEATURE_FLAGS.videoMessages,
    aiTranscription: flags?.aiTranscription ?? DEFAULT_COMPANY_FEATURE_FLAGS.aiTranscription,
  };
}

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