/**
 * M09/B1: the pure company feature constants (no DB import, safe for client bundles and lib/modules/catalogue.ts).
 * lib/company-features.ts re-exports every name, so existing imports are unchanged.
 */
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
  // Garage sector (automotive requirements §19): AI step of the registration / document scans and assisted reports.
  "aiGarageAssist",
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
  aiGarageAssist: false,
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
    aiGarageAssist: flags?.aiGarageAssist ?? DEFAULT_COMPANY_FEATURE_FLAGS.aiGarageAssist,
  };
}
