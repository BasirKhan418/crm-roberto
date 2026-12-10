/**
 * M09/B5: company-side module settings (hide / show), licence summary, module discovery and module
 * requests; the Super Admin list of module requests (M09-D13).
 *
 * - Every query filters { companyId } (the caller's company from the authorizer, never from input).
 * - Hidden ≠ disabled: hiding only changes CompanySubscription.hiddenModuleKeys (menus); the API stays allowed and
 *   the backward-compatible featureFlags never change.
 * - A company without a subscription (legacy, M09-D4) that hides a module gets its subscription materialised from
 *   its legacy flags first (planKey null + one explicit override per feature key, exactly like the B3 migration), so
 *   its resolved flags stay identical.
 * - Module requests: no Notification exists for Super Admins (Notification is per CRM user), so a request is an
 *   AuditLog entry (entityType "module", action "module_requested", newValue {moduleKey, message}) that the Super
 *   Admin reads through GET /api/admin/module-requests and the admin sidebar badge (M09-D13).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import "@/db/models/User"; // populate("performedBy")
import { recordAuditLog } from "@/db/repository/audit";
import { legacySubscriptionOverrides } from "@/db/repository/legacy-flag-overrides";
import { countSeatsInUse } from "@/db/repository/user-limit";
import { modulesHiddenForIndustry } from "@/lib/industry/modules";
import { MODULE_CATALOGUE, isCoreModuleKey, type ModuleCategory } from "@/lib/modules/catalogue";
import { getCompanyEntitlementContext, invalidateEntitlements, type CompanyEntitlements } from "@/lib/modules/entitlements";
import { licenceSummary, mergeModuleDefinitions, type EntitlementReason, type LicenceSummary } from "@/lib/modules/resolve-entitlements";
import { createI18nKey } from "@/lib/i18n/messages";
import { getUsage } from "@/lib/usage/quotas";
import { buildPagination } from "@/utils/api/query";

type ObjectIdT = mongoose.Types.ObjectId;
type Localized = { en: string; fr: string };

const GB = 1024 * 1024 * 1024;
export const MATERIALISED_REASON = "materialised from featureFlags (module settings)";

export type CompanyModuleRow = {
  key: string;
  name: Localized;
  description: Localized;
  category: ModuleCategory;
  entitled: boolean;
  hidden: boolean;
  reason: EntitlementReason;
  readOnly: boolean;
  includedInPlan: boolean;
  isAddon: boolean;
};

export type CompanyModulesView = {
  modules: CompanyModuleRow[];
  hiddenModuleKeys: string[];
  licence: LicenceSummary & {
    planName: Localized | null;
    source: CompanyEntitlements["source"];
    limits: CompanyEntitlements["limits"];
    usage: { users: number; storageGb: number };
  };
};

type DefinitionRow = {
  key: string;
  category: ModuleCategory;
  name?: Partial<Localized> | null;
  description?: Partial<Localized> | null;
  visibility?: "public" | "private" | "company_specific" | null;
  allowedCompanyIds?: ObjectIdT[] | null;
  isActive?: boolean | null;
  sortOrder?: number | null;
  dependsOn?: string[] | null;
  prices?: { monthlyCents?: number | null; yearlyCents?: number | null; currency?: string | null } | null;
  trialDays?: number | null;
};

type CatalogueEntry = {
  key: string;
  category: ModuleCategory;
  name: Localized;
  description: Localized;
  visibleToCompany: boolean;
  isActive: boolean;
  sortOrder: number;
  dependsOn: string[];
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
};

const localized = (value: Partial<Localized> | null | undefined, fallback: Localized): Localized => ({
  en: value?.en?.trim() ? value.en : fallback.en,
  fr: value?.fr?.trim() ? value.fr : fallback.fr,
});

/** Code catalogue merged with the DB definitions (names, prices, visibility, isActive), sorted. */
async function catalogueFor(companyId: ObjectIdT): Promise<CatalogueEntry[]> {
  const rows = await ModuleDefinition.find({})
    .select("key category name description visibility allowedCompanyIds isActive sortOrder dependsOn prices trialDays")
    .lean<DefinitionRow[]>();
  const merged = new Map(mergeModuleDefinitions(rows).map((row) => [row.key, row]));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const keys = [...new Set([...MODULE_CATALOGUE.map((row) => row.key), ...rows.map((row) => row.key)])];
  const entries: CatalogueEntry[] = [];
  for (const key of keys) {
    const code = MODULE_CATALOGUE.find((row) => row.key === key);
    const db = byKey.get(key);
    const definition = merged.get(key);
    if (!definition) continue;
    const fallback = code?.name ?? { en: key, fr: key };
    const visibleToCompany =
      definition.visibility === "public" ||
      (definition.visibility === "company_specific" && definition.allowedCompanyIds.some((id) => String(id) === String(companyId)));
    entries.push({
      key,
      category: definition.category,
      name: localized(db?.name, fallback),
      description: localized(db?.description, code?.description ?? { en: "", fr: "" }),
      visibleToCompany,
      isActive: definition.isActive,
      sortOrder: db?.sortOrder ?? code?.sortOrder ?? 1000,
      dependsOn: definition.dependsOn,
      prices: { monthlyCents: db?.prices?.monthlyCents ?? null, yearlyCents: db?.prices?.yearlyCents ?? null, currency: db?.prices?.currency || "EUR" },
      trialDays: db?.trialDays ?? 0,
    });
  }
  return entries.sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key));
}

async function subscriptionDetails(companyId: ObjectIdT) {
  return CompanySubscription.findOne({ companyId }).select("planKey addons hiddenModuleKeys").lean<{ planKey?: string | null; addons?: Array<{ moduleKey: string }>; hiddenModuleKeys?: string[] } | null>();
}

/**
 * GET /api/settings/modules: public (or company-specific for this company) modules + every entitled module (an
 * override may entitle a private one), with the licence summary. Never lists another company's restricted module,
 * never lists prices.
 */
export async function getCompanyModulesView(companyId: ObjectIdT, now: Date = new Date()): Promise<CompanyModulesView | null> {
  await ConnectDb();
  const context = await getCompanyEntitlementContext(companyId, { fresh: true });
  if (!context) return null;
  const { entitlements } = context;
  const [catalogue, subscription, users, usage] = await Promise.all([catalogueFor(companyId), subscriptionDetails(companyId), countSeatsInUse({ companyId, now }), getUsage(companyId)]);
  const plan = subscription?.planKey ? await Plan.findOne({ key: subscription.planKey }).select("key name includedModuleKeys").lean<{ key: string; name?: Partial<Localized>; includedModuleKeys?: string[] } | null>() : null;
  const planKeys = new Set(plan?.includedModuleKeys ?? []);
  const addonKeys = new Set((subscription?.addons ?? []).map((addon) => addon.moduleKey));

  const modules: CompanyModuleRow[] = [];
  for (const entry of catalogue) {
    const state = entitlements.modules[entry.key];
    if (!state) continue;
    const listed = state.entitled || (entry.visibleToCompany && entry.isActive);
    if (!listed) continue;
    modules.push({
      key: entry.key,
      name: entry.name,
      description: entry.description,
      category: entry.category,
      entitled: state.entitled,
      hidden: state.hidden,
      reason: state.reason,
      readOnly: state.readOnly,
      includedInPlan: entry.category === "core" || planKeys.has(entry.key),
      isAddon: addonKeys.has(entry.key),
    });
  }

  return {
    modules,
    hiddenModuleKeys: entitlements.hiddenModuleKeys,
    licence: {
      ...licenceSummary(entitlements),
      planName: plan ? localized(plan.name, { en: plan.key, fr: plan.key }) : null,
      source: entitlements.source,
      limits: entitlements.limits,
      usage: { users, storageGb: Math.round((usage.storageBytes / GB) * 1000) / 1000 },
    },
  };
}

export type ModulesFailure = { success: false; status: number; message: string; field?: string };

/** Creates the subscription of a legacy company from its flags (idempotent: an existing one is never touched). */
async function ensureSubscription(companyId: ObjectIdT, actorId: ObjectIdT | null, now: Date): Promise<void> {
  if (await CompanySubscription.exists({ companyId })) return;
  const company = await Company.findOne({ _id: companyId, deletedAt: null }).select("status featureFlags").lean<{ status?: string; featureFlags?: Record<string, boolean> | null } | null>();
  if (!company) return;
  const suspended = company.status === "suspended";
  try {
    await CompanySubscription.updateOne(
      { companyId },
      {
        $setOnInsert: {
          companyId,
          planKey: null,
          billingCycle: "custom",
          status: suspended ? "suspended" : "active",
          source: "manual",
          addons: [],
          extraUsers: 0,
          extraStorageGb: 0,
          overrides: legacySubscriptionOverrides(company.featureFlags, { reason: MATERIALISED_REASON, setBy: actorId, setAt: now }),
          hiddenModuleKeys: [],
          graceDays: 14,
          suspendedAt: suspended ? now : null,
          history: [{ at: now, by: actorId, action: "materialised", from: null, to: { planKey: null, source: "featureFlags" } }],
        },
      },
      { upsert: true }
    );
  } catch (error) {
    // A concurrent first write created it: the unique companyId index keeps one.
    if ((error as { code?: unknown })?.code !== 11000) throw error;
  }
}

/**
 * PATCH /api/settings/modules: replaces the hidden list. Only entitled non-core modules can be hidden; unknown key →
 * 400. Audited (old → new), history appended, entitlements invalidated. Returns the fresh view.
 */
export async function updateHiddenModules(params: {
  companyId: ObjectIdT;
  hiddenModuleKeys: string[];
  actorId: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<{ success: true; view: CompanyModulesView } | ModulesFailure> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const context = await getCompanyEntitlementContext(params.companyId, { fresh: true });
  if (!context) return { success: false, status: 404, message: createI18nKey("serverMessages.companyNotFound") };
  const modules = context.entitlements.modules;
  for (const key of params.hiddenModuleKeys) {
    if (!(key in modules)) return { success: false, status: 400, message: createI18nKey("settingsModules.errors.unknownModule"), field: "hiddenModuleKeys" };
    if (isCoreModuleKey(key)) return { success: false, status: 400, message: createI18nKey("settingsModules.errors.cannotHideCore"), field: "hiddenModuleKeys" };
    if (!modules[key].entitled) return { success: false, status: 400, message: createI18nKey("settingsModules.errors.cannotHideNotEntitled"), field: "hiddenModuleKeys" };
  }
  const before = [...context.entitlements.hiddenModuleKeys].sort();
  const actorId = /^[a-f0-9]{24}$/i.test(params.actorId) ? new mongoose.Types.ObjectId(params.actorId) : null;

  const current = await CompanySubscription.findOne({ companyId: params.companyId }).select("hiddenModuleKeys").lean<{ hiddenModuleKeys?: string[] } | null>();
  const stored = [...(current?.hiddenModuleKeys ?? [])].sort();
  // Modules outside the licence are not on the page: what was stored for them (industry) is kept for a later upgrade.
  const unseen = stored.filter((key) => modules[key]?.entitled !== true);
  const after = [...new Set([...params.hiddenModuleKeys, ...unseen])].sort();
  if (JSON.stringify(stored) !== JSON.stringify(after)) {
    if (!current && after.length === 0) {
      // Legacy company, nothing to hide: stay legacy.
    } else {
      await ensureSubscription(params.companyId, actorId, now);
      await CompanySubscription.updateOne(
        { companyId: params.companyId },
        {
          $set: { hiddenModuleKeys: after },
          $push: { history: { at: now, by: actorId, action: "hidden_modules", from: stored, to: after } },
        }
      );
      await invalidateEntitlements(params.companyId);
      await recordAuditLog({
        entityType: "companySettings",
        entityId: String(params.companyId),
        companyId: String(params.companyId),
        action: "updated",
        performedBy: params.actorId,
        fieldName: "modules.hiddenModuleKeys",
        oldValue: before,
        newValue: after,
        ipAddress: params.ipAddress ?? null,
        source: "api",
      });
    }
  }
  const view = await getCompanyModulesView(params.companyId, now);
  if (!view) return { success: false, status: 404, message: createI18nKey("serverMessages.companyNotFound") };
  return { success: true, view };
}

export type DiscoverableModule = {
  key: string;
  name: Localized;
  description: Localized;
  category: ModuleCategory;
  dependsOn: string[];
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
  /** G-09: the company's trade asks for this module (its industry template lists it). */
  recommended: boolean;
};

/** Modules the company's industry template lists (garage: businessCenter, expenses). Empty without an industry. */
async function industryModuleKeys(companyId: ObjectIdT): Promise<Set<string>> {
  const company = await Company.findOne({ _id: companyId }).select("industryKey").lean<{ industryKey?: string | null } | null>();
  if (!company?.industryKey) return new Set();
  const template = await IndustryTemplate.findOne({ key: company.industryKey }).select("moduleKeys").lean<{ moduleKeys?: string[] } | null>();
  return new Set(template?.moduleKeys ?? []);
}

/**
 * GET /api/settings/modules/catalogue: active, non-core modules visible to the company and not yet entitled.
 * G-09: the modules of the company's trade come first (recommended); the construction family goes last for a trade
 * that does not use it. Nothing is hidden: every module stays available to request.
 */
export async function listDiscoverableModules(companyId: ObjectIdT): Promise<DiscoverableModule[] | null> {
  await ConnectDb();
  const context = await getCompanyEntitlementContext(companyId, { fresh: true });
  if (!context) return null;
  const [catalogue, industryKeys] = await Promise.all([catalogueFor(companyId), industryModuleKeys(companyId)]);
  // Modules the industry hides (construction family for other trades, tender import for field service) come last:
  // still available to request, never pushed.
  const hiddenByIndustry = new Set(industryKeys.size > 0 ? modulesHiddenForIndustry([...industryKeys]) : []);
  const rank = (key: string) => (industryKeys.has(key) ? 0 : hiddenByIndustry.has(key) ? 2 : 1);
  return catalogue
    .filter((entry) => entry.category !== "core" && entry.isActive && entry.visibleToCompany && context.entitlements.modules[entry.key]?.entitled !== true)
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => rank(a.entry.key) - rank(b.entry.key) || a.index - b.index)
    .map(({ entry }) => ({
      key: entry.key,
      name: entry.name,
      description: entry.description,
      category: entry.category,
      dependsOn: entry.dependsOn,
      prices: entry.prices,
      trialDays: entry.trialDays,
      recommended: industryKeys.has(entry.key),
    }));
}

/**
 * POST /api/settings/modules/request. M11 turns this request into the Stripe add-on checkout (self-service payment
 * activation); in M09 it only informs the Super Admins (AuditLog entry read by GET /api/admin/module-requests).
 */
export async function requestModule(params: {
  companyId: ObjectIdT;
  moduleKey: string;
  message?: string | null;
  actorId: string;
  ipAddress?: string | null;
}): Promise<{ success: true; item: { moduleKey: string; requestedAt: string } } | ModulesFailure> {
  await ConnectDb();
  const discoverable = await listDiscoverableModules(params.companyId);
  if (!discoverable) return { success: false, status: 404, message: createI18nKey("serverMessages.companyNotFound") };
  const context = await getCompanyEntitlementContext(params.companyId, { fresh: true });
  if (context?.entitlements.modules[params.moduleKey]?.entitled) {
    return { success: false, status: 409, message: createI18nKey("settingsModules.errors.alreadyEntitled"), field: "moduleKey" };
  }
  if (!discoverable.some((entry) => entry.key === params.moduleKey)) {
    // Unknown, core, retired or restricted to other companies: never reveal which.
    return { success: false, status: 404, message: createI18nKey("settingsModules.errors.notAvailable"), field: "moduleKey" };
  }
  const entry = await recordAuditLog({
    entityType: "module",
    entityId: params.moduleKey,
    companyId: String(params.companyId),
    action: "module_requested",
    performedBy: params.actorId,
    fieldName: "module.request",
    newValue: { moduleKey: params.moduleKey, message: params.message?.trim() || null },
    ipAddress: params.ipAddress ?? null,
    source: "api",
  });
  return { success: true, item: { moduleKey: params.moduleKey, requestedAt: new Date(entry.performedAt as Date).toISOString() } };
}

export type ModuleRequestItem = {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string | null;
  moduleKey: string;
  message: string | null;
  requestedBy: { id: string; name: string | null; email: string | null } | null;
  requestedAt: string;
};

/** GET /api/admin/module-requests (Super Admin): newest first. */
export async function listModuleRequests(params: { companyId?: string; moduleKey?: string; page?: number; limit?: number }) {
  await ConnectDb();
  const page = params.page ?? 1;
  const limit = params.limit ?? 20;
  const query: Record<string, unknown> = { action: "module_requested" };
  if (params.companyId) query.companyId = new mongoose.Types.ObjectId(params.companyId);
  if (params.moduleKey) query.entityId = params.moduleKey;
  const [rows, total] = await Promise.all([
    AuditLog.find(query)
      .sort({ performedAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("performedBy", "name email")
      .populate("companyId", "name slug")
      .lean<
        Array<{
          _id: ObjectIdT;
          entityId: string;
          companyId: { _id: ObjectIdT; name?: string; slug?: string } | ObjectIdT | null;
          performedBy: { _id: ObjectIdT; name?: string; email?: string } | ObjectIdT | null;
          newValue?: { moduleKey?: string; message?: string | null } | null;
          performedAt: Date;
        }>
      >(),
    AuditLog.countDocuments(query),
  ]);
  const items: ModuleRequestItem[] = rows.map((row) => {
    const company = row.companyId && typeof row.companyId === "object" && "name" in row.companyId ? row.companyId : null;
    const actor = row.performedBy && typeof row.performedBy === "object" && "email" in row.performedBy ? row.performedBy : null;
    return {
      id: String(row._id),
      companyId: company ? String(company._id) : String(row.companyId ?? ""),
      companyName: company?.name ?? "",
      companySlug: company?.slug ?? null,
      moduleKey: row.newValue?.moduleKey ?? row.entityId,
      message: row.newValue?.message ?? null,
      requestedBy: actor ? { id: String(actor._id), name: actor.name ?? null, email: actor.email ?? null } : null,
      requestedAt: new Date(row.performedAt).toISOString(),
    };
  });
  return { items, pagination: buildPagination(page, limit, total) };
}

/** Admin sidebar badge: module requests of the last 30 days. */
export async function countRecentModuleRequests(now: Date = new Date()): Promise<number> {
  await ConnectDb();
  return AuditLog.countDocuments({ action: "module_requested", performedAt: { $gte: new Date(now.getTime() - 30 * 86_400_000) } });
}
