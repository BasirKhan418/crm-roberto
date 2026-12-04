/**
 * M09/B2 (lead contract): the PURE entitlement resolver of M09 §4.5. No DB, no clock (pass `now`), no server-only
 * import, 100 % branch coverage (tests/unit/modules/entitlements.test.ts). lib/modules/entitlements.ts loads the inputs
 * (company, subscription, plan, module definitions) and calls `resolveEntitlements`.
 *
 * Rules (M09 §4.5, decisions M09-D4…D6):
 * - company deleted → null (no entitlements at all).
 * - company.status "suspended" OR subscription.status "suspended" → suspended, every module off.
 * - NO subscription (legacy, M09-D4) → the legacy `Company.featureFlags` exactly as before M09
 *   (normalizeCompanyFeatureFlags: aiTenderImport follows construction); core always on; no dependency / visibility /
 *   retired rules (they did not exist), no limits (null = unlimited), reason "legacy".
 * - WITH a subscription, per non-core module, in this order:
 *   1. override enabled:false → off ("override"); override enabled:true → on ("override");
 *      else addon → on ("addon"); else included in the plan → on ("plan"); else off ("not_included");
 *   2. on but ModuleDefinition.isActive false → off ("retired") (also when forced by an override);
 *   3. on but not visible to the company (private / company_specific without the company) and NOT forced by an
 *      override → off ("not_visible");
 *   4. dependsOn (to a fixpoint): on but a dependency is off → off ("dependency");
 *   5. licence expired (status rules below) → every non-core module off ("expired").
 *   Core modules are always on ("core"); overrides, hiding and expiry never touch them.
 * - Status rules: trialing = active until trialEndsAt, then like past_due with the period end = trialEndsAt;
 *   past_due / grace = on with readOnlyWarning until (currentPeriodEnd ?? trialEndsAt) + graceDays (no end date → on
 *   with the warning); cancelled = on until (cancelAt ?? currentPeriodEnd) (no date → ended), then core only.
 * - featureFlags (backward compatible): featureFlags[k] = modules[k].entitled; hiding never changes it.
 * - hidden = listed in hiddenModuleKeys AND entitled AND not core (menus only).
 * - readOnly = not entitled (data kept, read-only export still possible; M09 §4.5 table).
 * - limits: maxUsers = plan.maxUsers + extraUsers (null plan limit or no plan = unlimited);
 *   storageGb = plan.storageGb + extraStorageGb + Σ (entitled addon quota.storageGb × quantity) (null = unlimited).
 */
import {
  COMPANY_FEATURE_KEYS,
  normalizeCompanyFeatureFlags,
  type CompanyFeatureFlags,
  type CompanyFeatureKey,
} from "@/lib/company-feature-keys";
import { MODULE_CATALOGUE, type CatalogueVisibility, type ModuleCategory } from "@/lib/modules/catalogue";

export const ENTITLEMENT_REASONS = [
  "core",
  "plan",
  "addon",
  "override",
  "legacy",
  "not_included",
  "dependency",
  "not_visible",
  "retired",
  "expired",
  "suspended",
] as const;
export type EntitlementReason = (typeof ENTITLEMENT_REASONS)[number];

export type LicenceStatus = "trialing" | "active" | "past_due" | "grace" | "cancelled" | "suspended";

export type ModuleDefinitionInput = {
  key: string;
  category: ModuleCategory;
  dependsOn?: string[] | null;
  visibility?: CatalogueVisibility | null;
  allowedCompanyIds?: Array<string | { toString(): string }> | null;
  isActive?: boolean | null;
  quota?: { storageGb?: number | null } | null;
};

export type PlanInput = {
  key: string;
  includedModuleKeys?: string[] | null;
  limits?: { maxUsers?: number | null; storageGb?: number | null } | null;
};

export type SubscriptionInput = {
  planKey?: string | null;
  status?: LicenceStatus | null;
  addons?: Array<{ moduleKey: string; quantity?: number | null }> | null;
  overrides?: Array<{ moduleKey: string; enabled: boolean }> | null;
  hiddenModuleKeys?: string[] | null;
  extraUsers?: number | null;
  extraStorageGb?: number | null;
  trialEndsAt?: Date | null;
  currentPeriodEnd?: Date | null;
  renewalDate?: Date | null;
  graceDays?: number | null;
  cancelAt?: Date | null;
};

export type CompanyInput = {
  id: string;
  status?: string | null;
  deletedAt?: Date | null;
  featureFlags?: Partial<CompanyFeatureFlags> | null;
};

export type ModuleEntitlement = {
  entitled: boolean;
  hidden: boolean;
  reason: EntitlementReason;
  readOnly: boolean;
};

export type CompanyEntitlements = {
  /** "legacy" = no CompanySubscription yet (pre-migration behaviour, M09-D4). */
  source: "legacy" | "subscription";
  suspended: boolean;
  status: LicenceStatus;
  /** Licence lapsed (trial ended / past due / grace): modules still on until accessEndsAt; banner in the CRM. */
  readOnlyWarning: boolean;
  /** cancelled but still inside its paid period (banner "Licence ends on …"). */
  cancelledInGrace: boolean;
  /** Licence ended: only core modules remain. */
  expired: boolean;
  /** When non-core access ends (past_due / grace / trial-ended / cancelled); null = no end known. */
  accessEndsAt: Date | null;
  planKey: string | null;
  trialEndsAt: Date | null;
  renewalDate: Date | null;
  currentPeriodEnd: Date | null;
  modules: Record<string, ModuleEntitlement>;
  featureFlags: CompanyFeatureFlags;
  hiddenModuleKeys: string[];
  limits: { maxUsers: number | null; storageGb: number | null };
};

export type ResolveEntitlementsInput = {
  company: CompanyInput | null;
  subscription: SubscriptionInput | null;
  plan: PlanInput | null;
  /** DB definitions; merged over the code catalogue by key (the catalogue guarantees every key exists). */
  moduleDefinitions: ModuleDefinitionInput[];
  now: Date;
};

const DAY_MS = 86_400_000;

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function nonNegative(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** A catalogue entry after the merge: every field is set. */
export type MergedModuleDefinition = {
  key: string;
  category: ModuleCategory;
  dependsOn: string[];
  visibility: CatalogueVisibility;
  allowedCompanyIds: Array<string | { toString(): string }>;
  isActive: boolean;
  quota: { storageGb?: number | null } | null;
};

/** Code catalogue entries overridden field by field by the DB definitions of the same key; unknown DB keys are kept. */
export function mergeModuleDefinitions(dbDefinitions: ModuleDefinitionInput[]): MergedModuleDefinition[] {
  const byKey = new Map<string, MergedModuleDefinition>();
  for (const row of MODULE_CATALOGUE) {
    byKey.set(row.key, { key: row.key, category: row.category, dependsOn: [...row.dependsOn], visibility: "public", allowedCompanyIds: [], isActive: true, quota: null });
  }
  for (const row of dbDefinitions) {
    const base = byKey.get(row.key);
    byKey.set(row.key, {
      key: row.key,
      // The code decides what is core (a DB row can never turn a core module into a sellable one or back).
      category: base?.category === "core" ? "core" : row.category === "core" ? "addon" : row.category,
      dependsOn: row.dependsOn ?? base?.dependsOn ?? [],
      visibility: row.visibility ?? "public",
      allowedCompanyIds: row.allowedCompanyIds ?? [],
      isActive: row.isActive ?? true,
      quota: row.quota ?? null,
    });
  }
  return [...byKey.values()];
}

type StatusState = {
  status: LicenceStatus;
  readOnlyWarning: boolean;
  cancelledInGrace: boolean;
  expired: boolean;
  accessEndsAt: Date | null;
};

/** M09 §4.5 status rules, evaluated at `now`. */
export function licenceState(subscription: SubscriptionInput, now: Date): StatusState {
  const status: LicenceStatus = subscription.status ?? "active";
  const graceDays = nonNegative(subscription.graceDays);
  const trialEndsAt = subscription.trialEndsAt ?? null;
  const periodEnd = subscription.currentPeriodEnd ?? null;

  const lapsed = (end: Date | null): StatusState => {
    if (!end) return { status, readOnlyWarning: true, cancelledInGrace: false, expired: false, accessEndsAt: null };
    const accessEndsAt = addDays(end, graceDays);
    const expired = now.getTime() >= accessEndsAt.getTime();
    return { status, readOnlyWarning: !expired, cancelledInGrace: false, expired, accessEndsAt };
  };

  switch (status) {
    case "trialing":
      if (!trialEndsAt || now.getTime() < trialEndsAt.getTime()) {
        return { status, readOnlyWarning: false, cancelledInGrace: false, expired: false, accessEndsAt: trialEndsAt };
      }
      return lapsed(trialEndsAt);
    case "past_due":
    case "grace":
      return lapsed(periodEnd ?? trialEndsAt);
    case "cancelled": {
      const end = subscription.cancelAt ?? periodEnd;
      const inGrace = Boolean(end && now.getTime() < end.getTime());
      return { status, readOnlyWarning: false, cancelledInGrace: inGrace, expired: !inGrace, accessEndsAt: end };
    }
    default:
      return { status, readOnlyWarning: false, cancelledInGrace: false, expired: false, accessEndsAt: null };
  }
}

function isVisibleTo(definition: MergedModuleDefinition, companyId: string): boolean {
  if (definition.visibility === "public") return true;
  if (definition.visibility === "private") return false;
  return definition.allowedCompanyIds.some((id) => String(id) === companyId);
}

function featureFlagsOf(modules: Record<string, ModuleEntitlement>): CompanyFeatureFlags {
  const flags = {} as CompanyFeatureFlags;
  for (const key of COMPANY_FEATURE_KEYS) flags[key] = modules[key]?.entitled === true;
  return flags;
}

function allOff(): CompanyFeatureFlags {
  const flags = {} as CompanyFeatureFlags;
  for (const key of COMPANY_FEATURE_KEYS) flags[key] = false;
  return flags;
}

export function resolveEntitlements(input: ResolveEntitlementsInput): CompanyEntitlements | null {
  const { company, subscription, plan, now } = input;
  if (!company || company.deletedAt) return null;

  const definitions = mergeModuleDefinitions(input.moduleDefinitions);
  const companySuspended = (company.status ?? "active") === "suspended";
  const base = {
    planKey: subscription?.planKey ?? null,
    trialEndsAt: subscription?.trialEndsAt ?? null,
    renewalDate: subscription?.renewalDate ?? null,
    currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
  };

  if (companySuspended || subscription?.status === "suspended") {
    return {
      ...base,
      source: subscription ? "subscription" : "legacy",
      suspended: true,
      status: "suspended",
      readOnlyWarning: false,
      cancelledInGrace: false,
      expired: false,
      accessEndsAt: null,
      modules: {},
      featureFlags: allOff(),
      hiddenModuleKeys: [],
      limits: { maxUsers: null, storageGb: null },
    };
  }

  const modules: Record<string, ModuleEntitlement> = {};

  if (!subscription) {
    // M09-D4: before the migration a company has no subscription: today's legacy flags, unchanged.
    const legacy = normalizeCompanyFeatureFlags(company.featureFlags);
    for (const definition of definitions) {
      if (definition.category === "core") {
        modules[definition.key] = { entitled: true, hidden: false, reason: "core", readOnly: false };
      } else if (definition.key in legacy) {
        const entitled = legacy[definition.key as CompanyFeatureKey];
        modules[definition.key] = { entitled, hidden: false, reason: "legacy", readOnly: !entitled };
      }
    }
    return {
      ...base,
      source: "legacy",
      suspended: false,
      status: "active",
      readOnlyWarning: false,
      cancelledInGrace: false,
      expired: false,
      accessEndsAt: null,
      modules,
      featureFlags: legacy,
      hiddenModuleKeys: [],
      limits: { maxUsers: null, storageGb: null },
    };
  }

  const state = licenceState(subscription, now);
  const overrides = new Map<string, boolean>();
  for (const override of subscription.overrides ?? []) overrides.set(override.moduleKey, override.enabled);
  const addonKeys = new Set((subscription.addons ?? []).map((addon) => addon.moduleKey));
  const planKeys = new Set(plan?.includedModuleKeys ?? []);
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));

  for (const definition of definitions) {
    if (definition.category === "core") {
      modules[definition.key] = { entitled: true, hidden: false, reason: "core", readOnly: false };
      continue;
    }
    const override = overrides.get(definition.key);
    let entitled: boolean;
    let reason: EntitlementReason;
    if (override === false) {
      entitled = false;
      reason = "override";
    } else if (override === true) {
      entitled = true;
      reason = "override";
    } else if (addonKeys.has(definition.key)) {
      entitled = true;
      reason = "addon";
    } else if (planKeys.has(definition.key)) {
      entitled = true;
      reason = "plan";
    } else {
      entitled = false;
      reason = "not_included";
    }
    if (entitled && definition.isActive === false) {
      entitled = false;
      reason = "retired";
    }
    if (entitled && override !== true && !isVisibleTo(definition, company.id)) {
      entitled = false;
      reason = "not_visible";
    }
    modules[definition.key] = { entitled, hidden: false, reason, readOnly: false };
  }

  // dependsOn to a fixpoint (a removal can cascade: construction → voiceMessages → aiTranscription).
  let changed = true;
  while (changed) {
    changed = false;
    for (const definition of definitions) {
      const entry = modules[definition.key];
      if (!entry.entitled || definition.category === "core") continue;
      const missing = definition.dependsOn.some((dependency) => modules[dependency]?.entitled !== true);
      if (missing) {
        modules[definition.key] = { ...entry, entitled: false, reason: "dependency" };
        changed = true;
      }
    }
  }

  if (state.expired) {
    for (const definition of definitions) {
      if (definition.category !== "core") modules[definition.key] = { ...modules[definition.key], entitled: false, reason: "expired" };
    }
  }

  const hidden = new Set(subscription.hiddenModuleKeys ?? []);
  const hiddenModuleKeys: string[] = [];
  for (const definition of definitions) {
    const entry = modules[definition.key];
    const isHidden = entry.entitled && definition.category !== "core" && hidden.has(definition.key);
    if (isHidden) hiddenModuleKeys.push(definition.key);
    modules[definition.key] = { ...entry, hidden: isHidden, readOnly: !entry.entitled };
  }

  const planMaxUsers = plan?.limits?.maxUsers ?? null;
  const planStorage = plan?.limits?.storageGb ?? null;
  let addonStorage = 0;
  for (const addon of subscription.addons ?? []) {
    const quota = byKey.get(addon.moduleKey)?.quota?.storageGb;
    if (modules[addon.moduleKey]?.entitled) addonStorage += nonNegative(quota) * Math.max(1, nonNegative(addon.quantity));
  }

  return {
    ...base,
    source: "subscription",
    suspended: false,
    status: state.status,
    readOnlyWarning: state.readOnlyWarning,
    cancelledInGrace: state.cancelledInGrace,
    expired: state.expired,
    accessEndsAt: state.accessEndsAt,
    modules,
    featureFlags: featureFlagsOf(modules),
    hiddenModuleKeys,
    limits: {
      maxUsers: planMaxUsers === null ? null : planMaxUsers + nonNegative(subscription.extraUsers),
      storageGb: planStorage === null ? null : planStorage + nonNegative(subscription.extraStorageGb) + addonStorage,
    },
  };
}

/** The CRM banner / checkMe `user.licence` view of the entitlements (no module map). */
export function licenceSummary(entitlements: CompanyEntitlements) {
  return {
    status: entitlements.status,
    planKey: entitlements.planKey,
    trialEndsAt: entitlements.trialEndsAt ? entitlements.trialEndsAt.toISOString() : null,
    renewalDate: entitlements.renewalDate ? entitlements.renewalDate.toISOString() : null,
    accessEndsAt: entitlements.accessEndsAt ? entitlements.accessEndsAt.toISOString() : null,
    readOnlyWarning: entitlements.readOnlyWarning,
    cancelledInGrace: entitlements.cancelledInGrace,
  };
}
export type LicenceSummary = ReturnType<typeof licenceSummary>;
