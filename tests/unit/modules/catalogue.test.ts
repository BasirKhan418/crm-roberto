import { describe, expect, it } from "vitest";

import { COMPANY_FEATURE_KEYS } from "@/lib/company-features";
import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import {
  BUSINESS_MODULES,
  CATALOGUE_MODULE_KEYS,
  CORE_MODULE_KEYS,
  DEFAULT_PLANS,
  MODULE_CATALOGUE,
  PRO_MODULES,
  STARTER_MODULES,
  catalogueModule,
  isCoreModuleKey,
  isFeatureModuleKey,
} from "@/lib/modules/catalogue";

describe("M09/B1 module catalogue", () => {
  it("lists every COMPANY_FEATURE_KEYS entry as a non-core module and nothing else", () => {
    const nonCore = MODULE_CATALOGUE.filter((row) => row.category !== "core").map((row) => row.key).sort();
    expect(nonCore).toEqual([...COMPANY_FEATURE_KEYS].sort());
  });

  it("has the eight core modules of M09 §B1, all category core", () => {
    expect(MODULE_CATALOGUE.filter((row) => row.category === "core").map((row) => row.key)).toEqual([...CORE_MODULE_KEYS]);
  });

  it("uses unique keys and unique sort orders", () => {
    expect(new Set(CATALOGUE_MODULE_KEYS).size).toBe(CATALOGUE_MODULE_KEYS.length);
    expect(new Set(MODULE_CATALOGUE.map((row) => row.sortOrder)).size).toBe(MODULE_CATALOGUE.length);
  });

  it("puts every dependsOn target in the catalogue and has no cycle", () => {
    const keys = new Set(CATALOGUE_MODULE_KEYS);
    for (const row of MODULE_CATALOGUE) for (const dependency of row.dependsOn) expect(keys.has(dependency)).toBe(true);
    const visit = (key: string, path: string[]): void => {
      expect(path).not.toContain(key);
      for (const dependency of catalogueModule(key)?.dependsOn ?? []) visit(dependency, [...path, key]);
    };
    for (const key of CATALOGUE_MODULE_KEYS) visit(key, []);
  });

  it("matches the M09 §B1 categories and dependencies of the premium modules", () => {
    expect(catalogueModule("construction")).toMatchObject({ category: "premium", dependsOn: ["businessCenter"] });
    expect(catalogueModule("voiceMessages")).toMatchObject({ category: "premium", dependsOn: ["construction"] });
    expect(catalogueModule("videoMessages")).toMatchObject({ category: "premium", dependsOn: ["construction"] });
    expect(catalogueModule("aiTranscription")).toMatchObject({ category: "premium", dependsOn: ["voiceMessages"] });
    expect(catalogueModule("aiTenderImport")).toMatchObject({ category: "premium", dependsOn: ["construction"] });
    for (const key of ["expenses", "tickets", "financialDashboard", "accountantPortal", "exports", "advancedRoles", "customFields", "workflows", "businessCenter"]) {
      expect(catalogueModule(key)?.category).toBe("addon");
    }
  });

  it("covers only real role-matrix module keys, each at most once, and every role-matrix key", () => {
    const covered = MODULE_CATALOGUE.flatMap((row) => row.moduleKeys);
    expect(new Set(covered).size).toBe(covered.length);
    for (const key of covered) expect(ROLE_MATRIX_MODULES).toContain(key);
    expect([...covered].sort()).toEqual([...ROLE_MATRIX_MODULES].sort());
  });

  // Universal Planning spec (18 Dec 2026) §6: every sector plans and records absences, so planning and absences moved
  // from the construction licence to the Business Center.
  it("keeps the M03–M08 module keys under their feature (construction lists the M08 dashboard)", () => {
    expect(catalogueModule("businessCenter")?.moduleKeys).toEqual(["projects", "tasks", "calendar", "documents", "projectFinancials", "planning", "absences", "hr", "hrConfidential", "hrTime", "hrTimeAll"]);
    expect(catalogueModule("construction")?.moduleKeys).not.toEqual(expect.arrayContaining(["planning"]));
    expect(catalogueModule("construction")?.moduleKeys).not.toEqual(expect.arrayContaining(["absences"]));
    expect(catalogueModule("construction")?.moduleKeys).toEqual(
      expect.arrayContaining(["tenders", "checklists", "materials", "purchaseOrders", "projectMedia", "projectChat", "progress", "amendments", "completion", "constructionDashboard"])
    );
  });

  it("has EN and FR names and descriptions everywhere", () => {
    for (const row of MODULE_CATALOGUE) {
      expect(row.name.en.length).toBeGreaterThan(0);
      expect(row.name.fr.length).toBeGreaterThan(0);
      expect(row.description.en.length).toBeGreaterThan(0);
      expect(row.description.fr.length).toBeGreaterThan(0);
    }
  });

  it("classifies keys", () => {
    expect(isCoreModuleKey("quotes")).toBe(true);
    expect(isCoreModuleKey("construction")).toBe(false);
    expect(isFeatureModuleKey("construction")).toBe(true);
    expect(isFeatureModuleKey("quotes")).toBe(false);
    expect(catalogueModule("nope")).toBeUndefined();
  });

  it("defines the three M09 plans (starter ⊂ pro ⊂ business) with the §B1 limits, 14 trial days, no core key", () => {
    expect(DEFAULT_PLANS.map((plan) => plan.key)).toEqual(["starter", "pro", "business"]);
    expect(STARTER_MODULES).toEqual(["expenses", "tickets", "exports"]);
    expect(PRO_MODULES).toEqual(expect.arrayContaining([...STARTER_MODULES, "financialDashboard", "accountantPortal", "customFields", "workflows", "businessCenter", "advancedRoles"]));
    expect(BUSINESS_MODULES).toEqual(expect.arrayContaining([...PRO_MODULES, "construction", "aiTenderImport"]));
    expect(DEFAULT_PLANS.map((plan) => plan.limits)).toEqual([
      { maxUsers: 3, storageGb: 5 },
      { maxUsers: 10, storageGb: 25 },
      { maxUsers: 30, storageGb: 100 },
    ]);
    for (const plan of DEFAULT_PLANS) {
      expect(plan.trialDays).toBe(14);
      for (const key of plan.includedModuleKeys) expect(isCoreModuleKey(key)).toBe(false);
      for (const key of plan.includedModuleKeys) for (const dependency of catalogueModule(key)?.dependsOn ?? []) expect(plan.includedModuleKeys).toContain(dependency);
    }
  });
});
