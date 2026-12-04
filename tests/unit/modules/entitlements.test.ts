import { describe, expect, it } from "vitest";

import { COMPANY_FEATURE_KEYS, DEFAULT_COMPANY_FEATURE_FLAGS, normalizeCompanyFeatureFlags } from "@/lib/company-features";
import { BUSINESS_MODULES, CORE_MODULE_KEYS, STARTER_MODULES } from "@/lib/modules/catalogue";
import {
  licenceState,
  licenceSummary,
  mergeModuleDefinitions,
  resolveEntitlements,
  type ModuleDefinitionInput,
  type PlanInput,
  type ResolveEntitlementsInput,
  type SubscriptionInput,
} from "@/lib/modules/resolve-entitlements";

const NOW = new Date("2026-12-15T12:00:00.000Z");
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW.getTime() + days * DAY);
const COMPANY = { id: "64b000000000000000000001", status: "active", deletedAt: null, featureFlags: null };
const BUSINESS: PlanInput = { key: "business", includedModuleKeys: [...BUSINESS_MODULES], limits: { maxUsers: 30, storageGb: 100 } };
const STARTER: PlanInput = { key: "starter", includedModuleKeys: [...STARTER_MODULES], limits: { maxUsers: 3, storageGb: 5 } };

function resolve(overrides: Partial<ResolveEntitlementsInput> & { subscription?: SubscriptionInput | null } = {}) {
  const result = resolveEntitlements({
    company: COMPANY,
    subscription: { status: "active", planKey: "business" },
    plan: BUSINESS,
    moduleDefinitions: [],
    now: NOW,
    ...overrides,
  });
  if (!result) throw new Error("expected entitlements");
  return result;
}

describe("M09/B2 resolveEntitlements — company state", () => {
  it("returns null for a missing or deleted company", () => {
    expect(resolveEntitlements({ company: null, subscription: null, plan: null, moduleDefinitions: [], now: NOW })).toBeNull();
    expect(resolveEntitlements({ company: { ...COMPANY, deletedAt: NOW }, subscription: null, plan: null, moduleDefinitions: [], now: NOW })).toBeNull();
  });

  it.each([
    ["company suspended, no subscription", { ...COMPANY, status: "suspended" }, null, "legacy"],
    ["company suspended, subscription active", { ...COMPANY, status: "suspended" }, { status: "active" as const }, "subscription"],
    ["subscription suspended, company active", COMPANY, { status: "suspended" as const, planKey: "business" }, "subscription"],
  ])("%s → suspended, every module off, no module map", (_label, company, subscription, source) => {
    const result = resolve({ company, subscription });
    expect(result).toMatchObject({ suspended: true, status: "suspended", source, modules: {}, hiddenModuleKeys: [], limits: { maxUsers: null, storageGb: null } });
    for (const key of COMPANY_FEATURE_KEYS) expect(result.featureFlags[key]).toBe(false);
  });

  it("treats a company without status as active", () => {
    expect(resolve({ company: { id: COMPANY.id }, subscription: null, plan: null }).suspended).toBe(false);
  });
});

describe("M09/B2 resolveEntitlements — legacy (no subscription, M09-D4)", () => {
  it.each([
    ["defaults (no flags stored)", null],
    ["construction on → aiTenderImport follows", { construction: true }],
    ["mixed flags", { expenses: false, tickets: false, advancedRoles: true, businessCenter: false, voiceMessages: true, aiTenderImport: false, construction: true }],
  ])("%s → featureFlags identical to normalizeCompanyFeatureFlags", (_label, flags) => {
    const result = resolve({ company: { ...COMPANY, featureFlags: flags }, subscription: null, plan: null });
    expect(result.featureFlags).toEqual(normalizeCompanyFeatureFlags(flags));
    expect(result).toMatchObject({ source: "legacy", status: "active", suspended: false, expired: false, planKey: null, limits: { maxUsers: null, storageGb: null } });
    for (const key of COMPANY_FEATURE_KEYS) {
      expect(result.modules[key]).toEqual({ entitled: result.featureFlags[key], hidden: false, reason: "legacy", readOnly: !result.featureFlags[key] });
    }
    for (const key of CORE_MODULE_KEYS) expect(result.modules[key]).toEqual({ entitled: true, hidden: false, reason: "core", readOnly: false });
  });

  it("ignores DB-only module keys that are not feature keys in legacy mode (no flag exists for them)", () => {
    const result = resolve({ subscription: null, plan: null, moduleDefinitions: [{ key: "futureModule", category: "addon" }] });
    expect(result.modules.futureModule).toBeUndefined();
    expect(result.featureFlags).toEqual(DEFAULT_COMPANY_FEATURE_FLAGS);
  });
});

describe("M09/B2 resolveEntitlements — sources", () => {
  it("core modules are always on, even when overridden off, hidden or expired", () => {
    const result = resolve({
      subscription: { status: "cancelled", cancelAt: at(-1), overrides: [{ moduleKey: "quotes", enabled: false }], hiddenModuleKeys: ["quotes"] },
      plan: null,
    });
    for (const key of CORE_MODULE_KEYS) expect(result.modules[key]).toEqual({ entitled: true, hidden: false, reason: "core", readOnly: false });
  });

  it("plan modules are on with reason plan; modules outside the plan are off with reason not_included", () => {
    const result = resolve({ subscription: { status: "active", planKey: "starter" }, plan: STARTER });
    expect(result.modules.expenses).toEqual({ entitled: true, hidden: false, reason: "plan", readOnly: false });
    expect(result.modules.construction).toEqual({ entitled: false, hidden: false, reason: "not_included", readOnly: true });
    expect(result.featureFlags).toMatchObject({ expenses: true, tickets: true, exports: true, businessCenter: false, construction: false });
  });

  it("an addon turns a module on (reason addon)", () => {
    const result = resolve({ subscription: { status: "active", planKey: "starter", addons: [{ moduleKey: "businessCenter" }] }, plan: STARTER });
    expect(result.modules.businessCenter).toMatchObject({ entitled: true, reason: "addon" });
  });

  it("override on wins over the plan; override off wins over plan and addon", () => {
    const on = resolve({ subscription: { status: "active", overrides: [{ moduleKey: "tickets", enabled: true }] }, plan: null });
    expect(on.modules.tickets).toMatchObject({ entitled: true, reason: "override" });
    const off = resolve({
      subscription: { status: "active", addons: [{ moduleKey: "expenses" }], overrides: [{ moduleKey: "expenses", enabled: false }, { moduleKey: "construction", enabled: false }] },
    });
    expect(off.modules.expenses).toMatchObject({ entitled: false, reason: "override", readOnly: true });
    expect(off.modules.construction).toMatchObject({ entitled: false, reason: "override" });
    expect(off.featureFlags.construction).toBe(false);
  });

  it("no plan and no addons → only core modules", () => {
    const result = resolve({ subscription: { status: "active" }, plan: null });
    for (const key of COMPANY_FEATURE_KEYS) expect(result.featureFlags[key]).toBe(false);
  });
});

describe("M09/B2 resolveEntitlements — catalogue rules", () => {
  it("a retired module is off even when forced by an override", () => {
    const definitions: ModuleDefinitionInput[] = [{ key: "tickets", category: "addon", isActive: false }];
    expect(resolve({ moduleDefinitions: definitions }).modules.tickets).toMatchObject({ entitled: false, reason: "retired" });
    expect(resolve({ moduleDefinitions: definitions, subscription: { status: "active", overrides: [{ moduleKey: "tickets", enabled: true }] } }).modules.tickets).toMatchObject({ entitled: false, reason: "retired" });
  });

  it.each([
    ["private", { visibility: "private" as const }, false],
    ["company_specific without the company", { visibility: "company_specific" as const, allowedCompanyIds: ["64b000000000000000000099"] }, false],
    ["company_specific without a list", { visibility: "company_specific" as const, allowedCompanyIds: null }, false],
    ["company_specific with the company (ObjectId-like)", { visibility: "company_specific" as const, allowedCompanyIds: [{ toString: () => COMPANY.id }] }, true],
    ["public", { visibility: "public" as const }, true],
    ["visibility missing", { visibility: null }, true],
  ])("visibility %s → entitled %s", (_label, definition, entitled) => {
    const result = resolve({ moduleDefinitions: [{ key: "expenses", category: "addon", ...definition }] });
    expect(result.modules.expenses.entitled).toBe(entitled);
    if (!entitled) expect(result.modules.expenses.reason).toBe("not_visible");
  });

  it("an override forces a module that is not visible to the company", () => {
    const result = resolve({
      moduleDefinitions: [{ key: "expenses", category: "addon", visibility: "private" }],
      subscription: { status: "active", overrides: [{ moduleKey: "expenses", enabled: true }] },
    });
    expect(result.modules.expenses).toMatchObject({ entitled: true, reason: "override" });
  });

  it("removes a module whose dependency is off, cascading (construction → voiceMessages → aiTranscription)", () => {
    const result = resolve({
      subscription: {
        status: "active",
        overrides: [
          { moduleKey: "businessCenter", enabled: false },
          { moduleKey: "voiceMessages", enabled: true },
          { moduleKey: "aiTranscription", enabled: true },
        ],
      },
    });
    expect(result.modules.construction).toMatchObject({ entitled: false, reason: "dependency" });
    expect(result.modules.voiceMessages).toMatchObject({ entitled: false, reason: "dependency" });
    expect(result.modules.aiTranscription).toMatchObject({ entitled: false, reason: "dependency" });
    expect(result.modules.aiTenderImport).toMatchObject({ entitled: false, reason: "dependency" });
    expect(result.featureFlags).toMatchObject({ businessCenter: false, construction: false, voiceMessages: false, aiTranscription: false });
  });

  it("keeps a module whose dependencies are on, and uses an unknown dependency as off", () => {
    expect(resolve().modules.construction).toMatchObject({ entitled: true, reason: "plan" });
    const result = resolve({ moduleDefinitions: [{ key: "tickets", category: "addon", dependsOn: ["doesNotExist"] }] });
    expect(result.modules.tickets).toMatchObject({ entitled: false, reason: "dependency" });
  });

  it("a DB row without dependsOn keeps the catalogue's; a DB-only module is resolved like any other", () => {
    const result = resolve({
      moduleDefinitions: [
        { key: "construction", category: "premium" },
        { key: "futureModule", category: "addon", dependsOn: null },
      ],
      subscription: { status: "active", planKey: "business", overrides: [{ moduleKey: "businessCenter", enabled: false }, { moduleKey: "futureModule", enabled: true }] },
    });
    expect(result.modules.construction.reason).toBe("dependency");
    expect(result.modules.futureModule).toMatchObject({ entitled: true, reason: "override" });
  });
});

describe("M09/B2 mergeModuleDefinitions", () => {
  it("never lets the DB turn a core module into a sellable one or a feature module into core", () => {
    const merged = mergeModuleDefinitions([
      { key: "quotes", category: "addon" },
      { key: "tickets", category: "core" },
      { key: "brandNew", category: "core" },
      { key: "construction", category: "premium", visibility: "private", allowedCompanyIds: ["x"], isActive: false, quota: { storageGb: 5 } },
    ]);
    const byKey = new Map(merged.map((row) => [row.key, row]));
    expect(byKey.get("quotes")?.category).toBe("core");
    expect(byKey.get("tickets")?.category).toBe("addon");
    expect(byKey.get("brandNew")?.category).toBe("addon");
    expect(byKey.get("construction")).toMatchObject({ visibility: "private", allowedCompanyIds: ["x"], isActive: false, quota: { storageGb: 5 }, dependsOn: ["businessCenter"] });
  });

  it("defaults a sparse DB row to public, active, no quota", () => {
    const merged = mergeModuleDefinitions([{ key: "tickets", category: "addon", visibility: null, allowedCompanyIds: null, isActive: null, quota: null }]);
    expect(merged.find((row) => row.key === "tickets")).toMatchObject({ visibility: "public", allowedCompanyIds: [], isActive: true, quota: null, dependsOn: [] });
  });
});

describe("M09/B2 licence status rules", () => {
  it.each<[string, SubscriptionInput, { expired: boolean; readOnlyWarning: boolean; cancelledInGrace: boolean; accessEndsAt: Date | null }]>([
    ["active", { status: "active" }, { expired: false, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: null }],
    ["status missing = active", {}, { expired: false, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: null }],
    ["trialing before trialEndsAt", { status: "trialing", trialEndsAt: at(3) }, { expired: false, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(3) }],
    ["trialing without an end date", { status: "trialing" }, { expired: false, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: null }],
    ["trialing after trialEndsAt, inside grace", { status: "trialing", trialEndsAt: at(-1), graceDays: 14 }, { expired: false, readOnlyWarning: true, cancelledInGrace: false, accessEndsAt: at(13) }],
    ["trialing after trialEndsAt + grace", { status: "trialing", trialEndsAt: at(-20), graceDays: 14 }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(-6) }],
    ["past_due within grace", { status: "past_due", currentPeriodEnd: at(-5), graceDays: 14 }, { expired: false, readOnlyWarning: true, cancelledInGrace: false, accessEndsAt: at(9) }],
    ["past_due exactly at the end of grace", { status: "past_due", currentPeriodEnd: at(-14), graceDays: 14 }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(0) }],
    ["past_due after grace", { status: "past_due", currentPeriodEnd: at(-30), graceDays: 14 }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(-16) }],
    ["past_due falls back to trialEndsAt", { status: "past_due", trialEndsAt: at(-2), graceDays: 0 }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(-2) }],
    ["past_due without any date", { status: "past_due" }, { expired: false, readOnlyWarning: true, cancelledInGrace: false, accessEndsAt: null }],
    ["grace within graceDays", { status: "grace", currentPeriodEnd: at(-1), graceDays: 3 }, { expired: false, readOnlyWarning: true, cancelledInGrace: false, accessEndsAt: at(2) }],
    ["grace with a negative graceDays counts 0", { status: "grace", currentPeriodEnd: at(-1), graceDays: -5 }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(-1) }],
    ["cancelled before cancelAt", { status: "cancelled", cancelAt: at(10) }, { expired: false, readOnlyWarning: false, cancelledInGrace: true, accessEndsAt: at(10) }],
    ["cancelled after cancelAt", { status: "cancelled", cancelAt: at(-1) }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: at(-1) }],
    ["cancelled falls back to currentPeriodEnd", { status: "cancelled", currentPeriodEnd: at(4) }, { expired: false, readOnlyWarning: false, cancelledInGrace: true, accessEndsAt: at(4) }],
    ["cancelled without any date", { status: "cancelled" }, { expired: true, readOnlyWarning: false, cancelledInGrace: false, accessEndsAt: null }],
  ])("%s", (_label, subscription, expected) => {
    expect(licenceState(subscription, NOW)).toMatchObject(expected);
  });

  it("an expired licence keeps only core modules (reason expired) and the featureFlags all off", () => {
    const result = resolve({ subscription: { status: "past_due", planKey: "business", currentPeriodEnd: at(-40), graceDays: 14 } });
    expect(result.expired).toBe(true);
    for (const key of COMPANY_FEATURE_KEYS) {
      expect(result.featureFlags[key]).toBe(false);
      expect(result.modules[key]).toMatchObject({ entitled: false, reason: "expired", readOnly: true });
    }
    expect(result.modules.quotes.entitled).toBe(true);
  });

  it("in grace the plan modules stay on with readOnlyWarning", () => {
    const result = resolve({ subscription: { status: "grace", planKey: "business", currentPeriodEnd: at(-1), graceDays: 14 } });
    expect(result).toMatchObject({ readOnlyWarning: true, expired: false, status: "grace" });
    expect(result.featureFlags.construction).toBe(true);
  });
});

describe("M09/B2 hidden modules", () => {
  it("hides entitled non-core modules only, and never changes featureFlags", () => {
    const visible = resolve();
    const result = resolve({ subscription: { status: "active", planKey: "business", hiddenModuleKeys: ["expenses", "quotes", "voiceMessages", "unknown"] } });
    expect(result.modules.expenses).toEqual({ entitled: true, hidden: true, reason: "plan", readOnly: false });
    expect(result.modules.quotes.hidden).toBe(false);
    expect(result.modules.voiceMessages.hidden).toBe(false);
    expect(result.hiddenModuleKeys).toEqual(["expenses"]);
    expect(result.featureFlags).toEqual(visible.featureFlags);
  });
});

describe("M09/B2 limits", () => {
  it("adds extra users and storage to the plan limits", () => {
    expect(resolve({ subscription: { status: "active", planKey: "starter", extraUsers: 2, extraStorageGb: 10 }, plan: STARTER }).limits).toEqual({ maxUsers: 5, storageGb: 15 });
  });

  it("counts addon storage quotas × quantity, only for entitled addons", () => {
    const result = resolve({
      plan: STARTER,
      moduleDefinitions: [
        { key: "businessCenter", category: "addon", quota: { storageGb: 20 } },
        { key: "construction", category: "premium", quota: { storageGb: 50 } },
        { key: "tickets", category: "addon", quota: { storageGb: null } },
      ],
      subscription: {
        status: "active",
        planKey: "starter",
        addons: [{ moduleKey: "businessCenter", quantity: 2 }, { moduleKey: "construction", quantity: null }, { moduleKey: "tickets" }],
        overrides: [{ moduleKey: "construction", enabled: false }],
      },
    });
    expect(result.limits).toEqual({ maxUsers: 3, storageGb: 5 + 40 });
  });

  it("null plan limits or no plan = unlimited; negative extras count 0; non-finite extras count 0", () => {
    expect(resolve({ plan: { key: "x", limits: { maxUsers: null, storageGb: null } }, subscription: { status: "active", extraUsers: 5 } }).limits).toEqual({ maxUsers: null, storageGb: null });
    expect(resolve({ plan: null, subscription: { status: "active" } }).limits).toEqual({ maxUsers: null, storageGb: null });
    expect(resolve({ plan: { key: "x" }, subscription: { status: "active" } }).limits).toEqual({ maxUsers: null, storageGb: null });
    expect(resolve({ plan: STARTER, subscription: { status: "active", extraUsers: -3, extraStorageGb: Number.NaN } }).limits).toEqual({ maxUsers: 3, storageGb: 5 });
  });
});

describe("M09/B2 licenceSummary", () => {
  it("serialises dates as ISO strings and nulls", () => {
    const withDates = resolve({ subscription: { status: "trialing", planKey: "business", trialEndsAt: at(3), renewalDate: at(30) } });
    expect(licenceSummary(withDates)).toEqual({
      status: "trialing",
      planKey: "business",
      trialEndsAt: at(3).toISOString(),
      renewalDate: at(30).toISOString(),
      accessEndsAt: at(3).toISOString(),
      readOnlyWarning: false,
      cancelledInGrace: false,
    });
    expect(licenceSummary(resolve({ subscription: null, plan: null }))).toEqual({
      status: "active",
      planKey: null,
      trialEndsAt: null,
      renewalDate: null,
      accessEndsAt: null,
      readOnlyWarning: false,
      cancelledInGrace: false,
    });
  });
});
