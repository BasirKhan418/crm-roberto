import { describe, expect, it } from "vitest";

import { COMPANY_FEATURE_KEYS, DEFAULT_COMPANY_FEATURE_FLAGS, normalizeCompanyFeatureFlags } from "@/lib/company-features";

describe("company feature flags (M02 keys)", () => {
  it("registers customFields and workflows", () => {
    expect(COMPANY_FEATURE_KEYS).toContain("customFields");
    expect(COMPANY_FEATURE_KEYS).toContain("workflows");
    expect(DEFAULT_COMPANY_FEATURE_FLAGS.customFields).toBe(true);
    expect(DEFAULT_COMPANY_FEATURE_FLAGS.workflows).toBe(true);
  });

  it("resolves missing keys of an existing company to true", () => {
    const flags = normalizeCompanyFeatureFlags({
      expenses: true,
      tickets: true,
      financialDashboard: true,
      accountantPortal: true,
      exports: true,
      advancedRoles: false,
    });
    expect(flags.customFields).toBe(true);
    expect(flags.workflows).toBe(true);
  });

  it("resolves null flags to the defaults", () => {
    expect(normalizeCompanyFeatureFlags(null)).toEqual(DEFAULT_COMPANY_FEATURE_FLAGS);
  });

  it("keeps an explicit false", () => {
    const flags = normalizeCompanyFeatureFlags({ customFields: false, workflows: false });
    expect(flags.customFields).toBe(false);
    expect(flags.workflows).toBe(false);
  });
});
