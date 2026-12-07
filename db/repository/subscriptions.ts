/**
 * M09/B4: company licences (CompanySubscription) for the Super Admin.
 *
 * - applySubscriptionChange(): PURE — the proposed change applied to a copy of the licence (state machine of
 *   lib/modules/subscription-state.ts, add-on / override edits by key, cancellation fields) + the history entries.
 *   PATCH persists it; the preview only resolves it (never saves).
 * - updateSubscription(): optimistic write (filter on the loaded updatedAt → 409 concurrentChange), history appended,
 *   AuditLog (old → new), Company.status kept in sync through syncCompanyStatusForLicence() (the ONE function doing
 *   it, also used by the licence cron), M09-D11 storage quota raise, invalidateEntitlements(companyId).
 * - A company without a licence (legacy, M09-D4) gets one on its first PATCH (defaults of the model: no plan,
 *   status active, manual); its entitlements then follow the licence (the preview shows what changes).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompanyUsage from "@/db/models/CompanyUsage";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import User from "@/db/models/User";
import {
  CommercialError,
  actorObjectId,
  assertSellableModuleKeys,
  loadModuleGraph,
  type ModuleGraphNode,
} from "@/db/repository/admin-commercial-common";
import { recordAuditLog } from "@/db/repository/audit";
import { alignModulesWithIndustry } from "@/db/repository/industry-workspace";
import { syncTrialAfterLicenceChange } from "@/db/repository/trial-conversion";
import { updateCompanyStatus } from "@/db/repository/super-admin";
import type { CompanyFeatureFlags } from "@/lib/company-feature-keys";
import { escapeRegex } from "@/lib/custom-fields/values";
import { CONSTRUCTION_FAMILY, isConstructionFamilyKey } from "@/lib/industry/modules";
import { CORE_MODULE_KEYS } from "@/lib/modules/catalogue";
import { invalidateEntitlements, loadEntitlementInputs } from "@/lib/modules/entitlements";
import {
  licenceSummary,
  resolveEntitlements,
  type CompanyEntitlements,
  type LicenceStatus,
  type ModuleDefinitionInput,
  type PlanInput,
  type ResolveEntitlementsInput,
  type SubscriptionInput,
} from "@/lib/modules/resolve-entitlements";
import { allowedTransitions, checkTransition } from "@/lib/modules/subscription-state";
import { usagePeriod } from "@/lib/usage/quotas";
import { buildPagination } from "@/utils/api/query";
import type { SubscriptionChange, SubscriptionListQuery } from "@/validators/admin-commercial.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type Actor = { adminId: string; ipAddress?: string | null; now?: Date };

export type AddonState = { moduleKey: string; quantity: number; addedAt: Date; addedBy: ObjectIdT | null; source: "manual" | "stripe" };
export type OverrideState = { moduleKey: string; enabled: boolean; reason: string; setBy: ObjectIdT | null; setAt: Date };
export type HistoryEntry = { at: Date; by: ObjectIdT | null; action: string; from: unknown; to: unknown };

/** The editable licence fields (what applySubscriptionChange reads and writes). */
export type SubscriptionState = {
  planKey: string | null;
  billingCycle: "monthly" | "yearly" | "custom";
  status: LicenceStatus;
  addons: AddonState[];
  overrides: OverrideState[];
  extraUsers: number;
  extraStorageGb: number;
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  renewalDate: Date | null;
  graceDays: number;
  cancelAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  suspendedAt: Date | null;
  cancelExpiredFor: Date | null;
};

export const STATE_FIELDS: ReadonlyArray<keyof SubscriptionState> = [
  "planKey",
  "billingCycle",
  "status",
  "addons",
  "overrides",
  "extraUsers",
  "extraStorageGb",
  "trialEndsAt",
  "currentPeriodStart",
  "currentPeriodEnd",
  "renewalDate",
  "graceDays",
  "cancelAt",
  "cancelledAt",
  "cancellationReason",
  "suspendedAt",
  "cancelExpiredFor",
];

export function defaultSubscriptionState(): SubscriptionState {
  return {
    planKey: null,
    billingCycle: "custom",
    status: "active",
    addons: [],
    overrides: [],
    extraUsers: 0,
    extraStorageGb: 0,
    trialEndsAt: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    renewalDate: null,
    graceDays: 14,
    cancelAt: null,
    cancelledAt: null,
    cancellationReason: null,
    suspendedAt: null,
    cancelExpiredFor: null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LeanSubscription = Record<string, any>;

export function stateOf(doc: LeanSubscription | null): SubscriptionState {
  const base = defaultSubscriptionState();
  if (!doc) return base;
  return {
    planKey: doc.planKey ?? null,
    billingCycle: doc.billingCycle ?? base.billingCycle,
    status: doc.status ?? base.status,
    addons: (doc.addons ?? []).map((addon: LeanSubscription) => ({
      moduleKey: addon.moduleKey,
      quantity: addon.quantity ?? 1,
      addedAt: addon.addedAt ? new Date(addon.addedAt) : new Date(0),
      addedBy: addon.addedBy ?? null,
      source: addon.source ?? "manual",
    })),
    overrides: (doc.overrides ?? []).map((override: LeanSubscription) => ({
      moduleKey: override.moduleKey,
      enabled: Boolean(override.enabled),
      reason: override.reason ?? "",
      setBy: override.setBy ?? null,
      setAt: override.setAt ? new Date(override.setAt) : new Date(0),
    })),
    extraUsers: doc.extraUsers ?? 0,
    extraStorageGb: doc.extraStorageGb ?? 0,
    trialEndsAt: doc.trialEndsAt ?? null,
    currentPeriodStart: doc.currentPeriodStart ?? null,
    currentPeriodEnd: doc.currentPeriodEnd ?? null,
    renewalDate: doc.renewalDate ?? null,
    graceDays: doc.graceDays ?? base.graceDays,
    cancelAt: doc.cancelAt ?? null,
    cancelledAt: doc.cancelledAt ?? null,
    cancellationReason: doc.cancellationReason ?? null,
    suspendedAt: doc.suspendedAt ?? null,
    cancelExpiredFor: doc.cancelExpiredFor ?? null,
  };
}

const sameDate = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

export type PlanLookup = { key: string; isActive: boolean } | null;

export type ChangeResult = {
  next: SubscriptionState;
  history: HistoryEntry[];
  statusChange: { from: LicenceStatus; to: LicenceStatus } | null;
  /** plan / extra storage / add-ons changed: the storage limit may have moved (M09-D11). */
  storageAffected: boolean;
};

/**
 * PURE: the licence after `change`. Throws CommercialError (400 unknown plan / module, 409 inactive plan, core module,
 * invalid transition). `plan` is the looked-up target plan when change.planKey is a string.
 */
export function applySubscriptionChange(params: {
  current: SubscriptionState;
  change: SubscriptionChange;
  graph: Map<string, ModuleGraphNode>;
  plan: PlanLookup;
  actorId: ObjectIdT | null;
  now: Date;
  /** No licence yet: the status in the body is the INITIAL status (any value), not a transition. */
  isNew?: boolean;
}): ChangeResult {
  const { current, change, graph, plan, actorId, now } = params;
  const next: SubscriptionState = { ...current, addons: current.addons.map((addon) => ({ ...addon })), overrides: current.overrides.map((override) => ({ ...override })) };
  const history: HistoryEntry[] = [];
  const log = (action: string, from: unknown, to: unknown) => history.push({ at: now, by: actorId, action, from, to });
  let storageAffected = false;

  if (change.planKey !== undefined && change.planKey !== current.planKey) {
    if (change.planKey !== null) {
      if (!plan || plan.key !== change.planKey) throw new CommercialError(400, "adminCommercial.errors.unknownPlan", { planKey: change.planKey });
      if (!plan.isActive) throw new CommercialError(409, "adminCommercial.errors.planInactive", { planKey: change.planKey });
    }
    next.planKey = change.planKey;
    log("plan_changed", current.planKey, change.planKey);
    storageAffected = true;
  }
  if (change.billingCycle !== undefined && change.billingCycle !== current.billingCycle) {
    next.billingCycle = change.billingCycle;
    log("billing_cycle_changed", current.billingCycle, change.billingCycle);
  }
  for (const field of ["trialEndsAt", "currentPeriodStart", "currentPeriodEnd", "renewalDate"] as const) {
    const value = change[field];
    if (value !== undefined && !sameDate(value, current[field])) {
      next[field] = value;
      log(`${field}_changed`, current[field], value);
    }
  }
  for (const field of ["graceDays", "extraUsers", "extraStorageGb"] as const) {
    const value = change[field];
    if (value !== undefined && value !== current[field]) {
      next[field] = value;
      log(`${field}_changed`, current[field], value);
      if (field === "extraStorageGb") storageAffected = true;
    }
  }

  assertSellableModuleKeys(graph, [...(change.addAddons ?? []).map((addon) => addon.moduleKey), ...(change.setOverrides ?? []).map((override) => override.moduleKey)]);
  for (const addon of change.addAddons ?? []) {
    const quantity = addon.quantity ?? 1;
    const existing = next.addons.find((row) => row.moduleKey === addon.moduleKey);
    if (existing) {
      if (existing.quantity !== quantity) {
        log("addon_updated", { moduleKey: addon.moduleKey, quantity: existing.quantity }, { moduleKey: addon.moduleKey, quantity });
        existing.quantity = quantity;
        storageAffected = true;
      }
      continue;
    }
    next.addons.push({ moduleKey: addon.moduleKey, quantity, addedAt: now, addedBy: actorId, source: "manual" });
    log("addon_added", null, { moduleKey: addon.moduleKey, quantity });
    storageAffected = true;
  }
  for (const key of change.removeAddons ?? []) {
    const index = next.addons.findIndex((row) => row.moduleKey === key);
    if (index < 0) continue;
    const [removed] = next.addons.splice(index, 1);
    log("addon_removed", { moduleKey: key, quantity: removed.quantity }, null);
    storageAffected = true;
  }
  for (const override of change.setOverrides ?? []) {
    const existing = next.overrides.find((row) => row.moduleKey === override.moduleKey);
    if (existing && existing.enabled === override.enabled && existing.reason === override.reason) continue;
    const row: OverrideState = { moduleKey: override.moduleKey, enabled: override.enabled, reason: override.reason, setBy: actorId, setAt: now };
    log("override_set", existing ? { moduleKey: existing.moduleKey, enabled: existing.enabled, reason: existing.reason } : null, { moduleKey: row.moduleKey, enabled: row.enabled, reason: row.reason });
    if (existing) Object.assign(existing, row);
    else next.overrides.push(row);
    storageAffected = true;
  }
  for (const key of change.removeOverrides ?? []) {
    const index = next.overrides.findIndex((row) => row.moduleKey === key);
    if (index < 0) continue;
    const [removed] = next.overrides.splice(index, 1);
    log("override_removed", { moduleKey: key, enabled: removed.enabled, reason: removed.reason }, null);
    storageAffected = true;
  }

  const target: LicenceStatus | undefined = change.cancel ? "cancelled" : change.status;
  let statusChange: ChangeResult["statusChange"] = null;
  if (target) {
    const verdict = params.isNew ? (target === current.status ? "noop" : "allowed") : checkTransition(current.status, target);
    if (verdict === "invalid") throw new CommercialError(409, "adminCommercial.errors.invalidTransition", { from: current.status, to: target, allowed: allowedTransitions(current.status) });
    if (verdict === "allowed") {
      statusChange = { from: current.status, to: target };
      next.status = target;
      log("status_changed", current.status, change.statusReason ? { status: target, reason: change.statusReason } : target);
      if (target === "suspended") next.suspendedAt = now;
      if (current.status === "suspended") next.suspendedAt = null;
      if (target === "cancelled") {
        next.cancelledAt = now;
        next.cancelAt = change.cancel ? change.cancel.cancelAt : current.cancelAt;
        next.cancellationReason = change.cancel?.reason ?? change.statusReason ?? null;
        next.cancelExpiredFor = null;
      }
      if (current.status === "cancelled") {
        next.cancelAt = null;
        next.cancelledAt = null;
        next.cancellationReason = null;
        next.cancelExpiredFor = null;
      }
    } else if (change.cancel && (!sameDate(change.cancel.cancelAt, current.cancelAt) || change.cancel.reason !== current.cancellationReason)) {
      // Already cancelled: a new end date / reason (the cron records the new end once).
      log("cancellation_changed", { cancelAt: current.cancelAt, reason: current.cancellationReason }, { cancelAt: change.cancel.cancelAt, reason: change.cancel.reason });
      next.cancelAt = change.cancel.cancelAt;
      next.cancellationReason = change.cancel.reason;
      next.cancelExpiredFor = null;
    }
  }
  return { next, history, statusChange, storageAffected };
}

// ── reads ────────────────────────────────────────────────────────────────────

type CompanyRow = {
  _id: ObjectIdT;
  name?: string;
  slug?: string;
  status?: string;
  industryKey?: string | null;
  deletedAt?: Date | null;
  quotas?: { storageGb?: number } | null;
  featureFlags?: Record<string, unknown> | null;
};

async function loadCompany(companyId: string): Promise<CompanyRow> {
  const company = await Company.findOne({ _id: new mongoose.Types.ObjectId(companyId), deletedAt: null })
    .select("_id name slug status industryKey deletedAt quotas featureFlags")
    .lean<CompanyRow | null>();
  if (!company) throw new CommercialError(404, "adminCommercial.errors.companyNotFound");
  return company;
}

async function lookupPlan(planKey: string | null | undefined): Promise<PlanLookup> {
  if (typeof planKey !== "string") return null;
  const plan = await Plan.findOne({ key: planKey }).select("key isActive").lean<{ key: string; isActive?: boolean } | null>();
  return plan ? { key: plan.key, isActive: plan.isActive !== false } : null;
}

function entitlementsView(entitlements: CompanyEntitlements | null) {
  if (!entitlements) return null;
  return {
    source: entitlements.source,
    suspended: entitlements.suspended,
    status: entitlements.status,
    readOnlyWarning: entitlements.readOnlyWarning,
    cancelledInGrace: entitlements.cancelledInGrace,
    expired: entitlements.expired,
    accessEndsAt: entitlements.accessEndsAt,
    planKey: entitlements.planKey,
    limits: entitlements.limits,
    modules: entitlements.modules,
    featureFlags: entitlements.featureFlags,
    hiddenModuleKeys: entitlements.hiddenModuleKeys,
    licence: licenceSummary(entitlements),
  };
}

export async function getSubscriptionDetail(companyId: string, now: Date = new Date()) {
  await ConnectDb();
  const company = await loadCompany(companyId);
  const [subscription, inputs] = await Promise.all([
    CompanySubscription.findOne({ companyId: company._id }).lean<LeanSubscription | null>(),
    loadEntitlementInputs(company._id, now),
  ]);
  const entitlements = inputs ? resolveEntitlements(inputs) : null;
  const status: LicenceStatus = subscription?.status ?? "active";
  return {
    company: { id: String(company._id), name: company.name ?? "", slug: company.slug ?? "", status: company.status ?? "active", industryKey: company.industryKey ?? null },
    subscription,
    entitlements: entitlementsView(entitlements),
    allowedTransitions: subscription ? allowedTransitions(status) : allowedTransitions("active"),
  };
}

// ── company status sync (the ONE place) ─────────────────────────────────────

/**
 * Keeps Company.status (what checkMe / the authorizer read) in line with the licence status, through the existing
 * updateCompanyStatus (audited there):
 * - "suspended": remembers the members that are active right now (updateCompanyStatus suspends every member), then
 *   suspends the company;
 * - "active": reactivates the company and restores exactly the members the licence suspension switched off.
 */
export async function syncCompanyStatusForLicence(params: { companyId: string; status: "suspended" | "active"; actorId: string; ipAddress?: string | null }): Promise<void> {
  const companyId = new mongoose.Types.ObjectId(params.companyId);
  if (params.status === "suspended") {
    const active = await User.find({ companyId, role: { $ne: "super_admin" }, account_status: { $ne: "suspended" } })
      .select("_id")
      .limit(10_000)
      .lean<Array<{ _id: ObjectIdT }>>();
    await CompanySubscription.updateOne({ companyId }, { $addToSet: { suspendedUserIds: { $each: active.map((user) => user._id) } } });
    const result = await updateCompanyStatus({ companyId: params.companyId, status: "suspended", performedBy: params.actorId, ipAddress: params.ipAddress ?? null });
    if (!result.success) throw new CommercialError(result.status, "adminCommercial.errors.companyNotFound");
    return;
  }
  const company = await Company.findOne({ _id: companyId }).select("status").lean<{ status?: string } | null>();
  if (company?.status === "suspended") {
    const result = await updateCompanyStatus({ companyId: params.companyId, status: "active", performedBy: params.actorId, ipAddress: params.ipAddress ?? null });
    if (!result.success) throw new CommercialError(result.status, "adminCommercial.errors.companyNotFound");
  }
  const subscription = await CompanySubscription.findOne({ companyId }).select("suspendedUserIds").lean<{ suspendedUserIds?: ObjectIdT[] } | null>();
  const ids = subscription?.suspendedUserIds ?? [];
  if (ids.length > 0) {
    await User.updateMany({ _id: { $in: ids }, companyId, account_status: "suspended" }, { $set: { account_status: "active", suspendedWithCompany: false } });
  }
  await CompanySubscription.updateOne({ companyId }, { $set: { suspendedUserIds: [] } });
}

/** M09-D11: raise Company.quotas.storageGb to the licence's storage limit (never lowers it; audited). */
async function raiseStorageQuota(company: CompanyRow, actor: Actor, now: Date): Promise<void> {
  const inputs = await loadEntitlementInputs(company._id, now);
  const limit = inputs ? resolveEntitlements(inputs)?.limits.storageGb ?? null : null;
  if (limit === null) return;
  const before = await Company.findOne({ _id: company._id }).select("quotas").lean<{ quotas?: { storageGb?: number } | null } | null>();
  const current = typeof before?.quotas?.storageGb === "number" ? before.quotas.storageGb : 10;
  if (current >= limit) return;
  if (!before?.quotas || typeof before.quotas !== "object") await Company.updateOne({ _id: company._id, quotas: { $not: { $type: "object" } } }, { $set: { quotas: {} } });
  await Company.updateOne({ _id: company._id }, { $set: { "quotas.storageGb": limit } });
  await recordAuditLog({
    entityType: "user",
    entityId: String(company._id),
    companyId: String(company._id),
    action: "updated",
    performedBy: actor.adminId,
    fieldName: "company.quotas",
    oldValue: { storageGb: current },
    newValue: { storageGb: limit, reason: "licence storage limit (M09-D11)" },
    ipAddress: actor.ipAddress ?? null,
    source: "api",
  });
}

function snapshot(state: SubscriptionState | null): Record<string, unknown> | null {
  if (!state) return null;
  return {
    ...state,
    addons: state.addons.map((addon) => ({ moduleKey: addon.moduleKey, quantity: addon.quantity })),
    overrides: state.overrides.map((override) => ({ moduleKey: override.moduleKey, enabled: override.enabled, reason: override.reason })),
  };
}

async function prepareChange(companyId: string, change: SubscriptionChange, actor: Actor) {
  const now = actor.now ?? new Date();
  const company = await loadCompany(companyId);
  const doc = await CompanySubscription.findOne({ companyId: company._id }).lean<LeanSubscription | null>();
  const current = stateOf(doc);
  const [graph, plan] = await Promise.all([loadModuleGraph(), lookupPlan(change.planKey)]);
  const result = applySubscriptionChange({ current, change, graph, plan, actorId: actorObjectId(actor.adminId), now, isNew: !doc });
  return { now, company, doc, current, result };
}

/** The Super Admin added a construction module to this company on purpose (add-on or override), not through its plan. */
function constructionSwitchedOn(before: SubscriptionState, after: SubscriptionState): boolean {
  const chosen = (state: SubscriptionState) =>
    new Set([...state.addons.map((addon) => addon.moduleKey), ...state.overrides.filter((override) => override.enabled).map((override) => override.moduleKey)].filter(isConstructionFamilyKey));
  const had = chosen(before);
  return [...chosen(after)].some((key) => !had.has(key));
}

/** PATCH /api/admin/subscriptions/[companyId]. */
export async function updateSubscription(companyId: string, change: SubscriptionChange, actor: Actor) {
  await ConnectDb();
  const { now, company, doc, current, result } = await prepareChange(companyId, change, actor);
  if (result.history.length === 0) return getSubscriptionDetail(companyId, now);

  const set: Record<string, unknown> = {};
  for (const field of STATE_FIELDS) set[field] = result.next[field];
  if (!doc) {
    try {
      await CompanySubscription.create({
        companyId: company._id,
        source: "manual",
        ...set,
        history: [{ at: now, by: actorObjectId(actor.adminId), action: "created", from: null, to: { planKey: result.next.planKey, status: result.next.status } }, ...result.history],
      });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) throw new CommercialError(409, "adminCommercial.errors.concurrentChange");
      throw error;
    }
  } else {
    const written = await CompanySubscription.updateOne(
      { _id: doc._id, status: current.status, updatedAt: doc.updatedAt },
      { $set: set, $push: { history: { $each: result.history } } }
    );
    if (written.modifiedCount !== 1) throw new CommercialError(409, "adminCommercial.errors.concurrentChange");
  }

  if (result.statusChange?.to === "suspended") {
    await syncCompanyStatusForLicence({ companyId, status: "suspended", actorId: actor.adminId, ipAddress: actor.ipAddress });
  } else if (result.statusChange?.to === "active") {
    await syncCompanyStatusForLicence({ companyId, status: "active", actorId: actor.adminId, ipAddress: actor.ipAddress });
  }

  await recordAuditLog({
    entityType: "subscription",
    entityId: String(company._id),
    companyId: String(company._id),
    action: !doc ? "created" : result.statusChange ? "status_changed" : "updated",
    performedBy: actor.adminId,
    fieldName: "subscription",
    oldValue: doc ? snapshot(current) : null,
    newValue: snapshot(result.next),
    ipAddress: actor.ipAddress ?? null,
    source: "api",
  });
  // The first licence of a company follows its industry; a construction module switched on by hand is shown.
  if (!doc) await alignModulesWithIndustry({ companyId: company._id, actorId: actor.adminId, now });
  const switchedOn = constructionSwitchedOn(current, result.next);
  if (doc && switchedOn) await CompanySubscription.updateOne({ companyId: company._id }, { $pullAll: { hiddenModuleKeys: [...CONSTRUCTION_FAMILY] } });
  await invalidateEntitlements(company._id);
  if (result.storageAffected) await raiseStorageQuota(company, actor, now);
  // A trial company given a paid plan is converted (quotas, restrictions and read-only mode stop).
  await syncTrialAfterLicenceChange({ companyId: company._id, planKey: result.next.planKey ?? null, status: result.next.status, actorId: actor.adminId, now });
  return getSubscriptionDetail(companyId, now);
}

// ── preview (never saves) ───────────────────────────────────────────────────

function asSubscriptionInput(state: SubscriptionState, hiddenModuleKeys: string[]): SubscriptionInput {
  return {
    planKey: state.planKey,
    status: state.status,
    addons: state.addons.map((addon) => ({ moduleKey: addon.moduleKey, quantity: addon.quantity })),
    overrides: state.overrides.map((override) => ({ moduleKey: override.moduleKey, enabled: override.enabled })),
    hiddenModuleKeys,
    extraUsers: state.extraUsers,
    extraStorageGb: state.extraStorageGb,
    trialEndsAt: state.trialEndsAt,
    currentPeriodEnd: state.currentPeriodEnd,
    renewalDate: state.renewalDate,
    graceDays: state.graceDays,
    cancelAt: state.cancelAt,
  };
}

function summaryOf(entitlements: CompanyEntitlements | null) {
  return entitlements
    ? {
        source: entitlements.source,
        status: entitlements.status,
        suspended: entitlements.suspended,
        planKey: entitlements.planKey,
        limits: entitlements.limits,
        readOnlyWarning: entitlements.readOnlyWarning,
        expired: entitlements.expired,
        entitledModuleKeys: Object.entries(entitlements.modules)
          .filter(([, module]) => module.entitled)
          .map(([key]) => key)
          .sort(),
      }
    : null;
}

/** POST /api/admin/subscriptions/[companyId]/preview: the resolved entitlements before / after, nothing written. */
export async function previewSubscriptionChange(companyId: string, change: SubscriptionChange, actor: Actor) {
  await ConnectDb();
  const { now, company, doc, result } = await prepareChange(companyId, change, actor);
  const inputs = await loadEntitlementInputs(company._id, now);
  if (!inputs) throw new CommercialError(404, "adminCommercial.errors.companyNotFound");
  const before = resolveEntitlements(inputs);
  const planKey = result.next.planKey;
  const plan = planKey === inputs.plan?.key ? inputs.plan : planKey ? await Plan.findOne({ key: planKey }).select("key includedModuleKeys limits").lean<PlanInput | null>() : null;
  let companyStatus = inputs.company?.status ?? "active";
  if (result.statusChange?.to === "suspended") companyStatus = "suspended";
  if (result.statusChange?.to === "active") companyStatus = "active";
  const afterInputs: ResolveEntitlementsInput = {
    ...inputs,
    company: inputs.company ? { ...inputs.company, status: companyStatus } : null,
    subscription: asSubscriptionInput(result.next, doc?.hiddenModuleKeys ?? []),
    plan: plan ?? null,
  };
  const after = resolveEntitlements(afterInputs);
  const beforeSummary = summaryOf(before);
  const afterSummary = summaryOf(after);
  const beforeKeys = new Set(beforeSummary?.entitledModuleKeys ?? []);
  const afterKeys = new Set(afterSummary?.entitledModuleKeys ?? []);
  return {
    saved: false as const,
    before: beforeSummary,
    after: afterSummary,
    diff: {
      gained: [...afterKeys].filter((key) => !beforeKeys.has(key)).sort(),
      lost: [...beforeKeys].filter((key) => !afterKeys.has(key)).sort(),
      limits: {
        maxUsers: { from: before?.limits.maxUsers ?? null, to: after?.limits.maxUsers ?? null },
        storageGb: { from: before?.limits.storageGb ?? null, to: after?.limits.storageGb ?? null },
      },
      status: { from: before?.status ?? null, to: after?.status ?? null },
      changes: result.history.map((entry) => ({ action: entry.action, from: entry.from, to: entry.to })),
    },
  };
}

// ── overview ────────────────────────────────────────────────────────────────

export type SubscriptionOverviewRow = {
  companyId: string;
  company: { name: string; slug: string; status: string; industryKey: string | null };
  planKey: string | null;
  planName: { en: string; fr: string } | null;
  source: "legacy" | "subscription";
  status: LicenceStatus | null;
  billingCycle: string | null;
  users: { used: number; limit: number | null };
  storage: { usedBytes: number; limitGb: number | null };
  addons: Array<{ moduleKey: string; quantity: number }>;
  trialEndsAt: Date | null;
  renewalDate: Date | null;
  currentPeriodEnd: Date | null;
  cancelAt: Date | null;
  readOnlyWarning: boolean;
  /** Entitled non-core modules. */
  entitledModuleCount: number;
};

const SORT_FIELDS: Record<NonNullable<SubscriptionListQuery["sort"]>, string> = {
  name: "name",
  status: "sub.status",
  planKey: "sub.planKey",
  trialEndsAt: "sub.trialEndsAt",
  renewalDate: "sub.renewalDate",
  currentPeriodEnd: "sub.currentPeriodEnd",
  createdAt: "createdAt",
};

export const OVERVIEW_EXPORT_MAX_ROWS = 10_000;

type OverviewCompany = CompanyRow & { createdAt?: Date; sub?: LeanSubscription | null };

export async function listSubscriptionOverview(query: SubscriptionListQuery, options: { now?: Date; all?: boolean } = {}) {
  await ConnectDb();
  const now = options.now ?? new Date();
  const page = options.all ? 1 : (query.page ?? 1);
  const limit = options.all ? OVERVIEW_EXPORT_MAX_ROWS : (query.limit ?? 25);

  const match: Record<string, unknown> = { deletedAt: null };
  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    match.$or = [{ name: regex }, { slug: regex }];
  }
  const after: Record<string, unknown> = {};
  if (query.status === "legacy") after.sub = { $exists: false };
  else if (query.status && query.status !== "all") after["sub.status"] = query.status;
  if (query.planKey) after["sub.planKey"] = query.planKey;
  if (query.expiringWithinDays) {
    const until = new Date(now.getTime() + query.expiringWithinDays * 86_400_000);
    const window = { $gte: now, $lte: until };
    after.$or = [{ "sub.trialEndsAt": window }, { "sub.renewalDate": window }, { "sub.currentPeriodEnd": window }, { "sub.cancelAt": window }];
  }
  const direction = query.order === "desc" ? -1 : 1;
  const sort: Record<string, 1 | -1> = { [SORT_FIELDS[query.sort ?? "name"]]: direction, _id: direction };

  const [facet] = await Company.aggregate<{ rows: OverviewCompany[]; total: Array<{ count: number }> }>([
    { $match: match },
    { $project: { name: 1, slug: 1, status: 1, industryKey: 1, quotas: 1, featureFlags: 1, createdAt: 1 } },
    { $lookup: { from: CompanySubscription.collection.name, localField: "_id", foreignField: "companyId", as: "sub" } },
    { $unwind: { path: "$sub", preserveNullAndEmptyArrays: true } },
    { $project: { "sub.history": 0, "sub.suspendedUserIds": 0 } },
    ...(Object.keys(after).length > 0 ? [{ $match: after }] : []),
    { $sort: sort },
    { $facet: { rows: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: "count" }] } },
  ]);
  const companies = facet?.rows ?? [];
  const total = facet?.total[0]?.count ?? 0;
  const ids = companies.map((company) => company._id);
  const period = usagePeriod(now);

  const [userCounts, storageRows, moduleDefinitions, plans] = await Promise.all([
    ids.length
      ? User.aggregate<{ _id: ObjectIdT; count: number }>([
          { $match: { companyId: { $in: ids }, account_status: "active", accessRevokedAt: null, invitationStatus: { $in: ["none", "accepted", "pending"] } } },
          { $group: { _id: "$companyId", count: { $sum: 1 } } },
        ])
      : [],
    ids.length
      ? CompanyUsage.aggregate<{ _id: ObjectIdT; storageBytes: number }>([
          { $match: { companyId: { $in: ids }, period: { $lte: period } } },
          // M09/T7: descending on both keys = the unique {companyId, period} index walked backwards (a DISTINCT_SCAN, one
          // key per company), instead of companyId_1 + a blocking SORT; $first is still each company's latest period.
          { $sort: { companyId: -1, period: -1 } },
          { $group: { _id: "$companyId", storageBytes: { $first: "$storageBytes" } } },
        ])
      : [],
    ModuleDefinition.find({}).select("key category dependsOn visibility allowedCompanyIds isActive quota").lean<ModuleDefinitionInput[]>(),
    Plan.find({}).select("key name includedModuleKeys limits").lean<Array<PlanInput & { name?: { en: string; fr: string } }>>(),
  ]);
  const usersBy = new Map(userCounts.map((row) => [String(row._id), row.count]));
  const storageBy = new Map(storageRows.map((row) => [String(row._id), row.storageBytes ?? 0]));
  const planBy = new Map(plans.map((plan) => [plan.key, plan]));
  const coreKeys = new Set<string>(CORE_MODULE_KEYS);

  const rows: SubscriptionOverviewRow[] = companies.map((company) => {
    const sub = company.sub ?? null;
    const plan = sub?.planKey ? (planBy.get(sub.planKey) ?? null) : null;
    const entitlements = resolveEntitlements({
      company: { id: String(company._id), status: company.status ?? "active", deletedAt: null, featureFlags: (company.featureFlags ?? null) as Partial<CompanyFeatureFlags> | null },
      subscription: sub as SubscriptionInput | null,
      plan,
      moduleDefinitions,
      now,
    });
    const quotaGb = typeof company.quotas?.storageGb === "number" ? company.quotas.storageGb : 10;
    const licenceGb = entitlements?.limits.storageGb ?? null;
    return {
      companyId: String(company._id),
      company: { name: company.name ?? "", slug: company.slug ?? "", status: company.status ?? "active", industryKey: company.industryKey ?? null },
      planKey: sub?.planKey ?? null,
      planName: plan?.name ? { en: plan.name.en ?? "", fr: plan.name.fr ?? "" } : null,
      source: sub ? "subscription" : "legacy",
      status: sub?.status ?? null,
      billingCycle: sub?.billingCycle ?? null,
      users: { used: usersBy.get(String(company._id)) ?? 0, limit: entitlements?.limits.maxUsers ?? null },
      storage: { usedBytes: storageBy.get(String(company._id)) ?? 0, limitGb: licenceGb === null ? quotaGb : Math.min(quotaGb, licenceGb) },
      addons: (sub?.addons ?? []).map((addon: LeanSubscription) => ({ moduleKey: addon.moduleKey, quantity: addon.quantity ?? 1 })),
      trialEndsAt: sub?.trialEndsAt ?? null,
      renewalDate: sub?.renewalDate ?? null,
      currentPeriodEnd: sub?.currentPeriodEnd ?? null,
      cancelAt: sub?.cancelAt ?? null,
      readOnlyWarning: entitlements?.readOnlyWarning ?? false,
      entitledModuleCount: Object.entries(entitlements?.modules ?? {}).filter(([key, module]) => module.entitled && !coreKeys.has(key)).length,
    };
  });

  return { items: rows, pagination: buildPagination(page, limit, total) };
}
