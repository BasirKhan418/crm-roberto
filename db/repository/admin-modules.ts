/**
 * M09/B4: Super Admin module catalogue (ModuleDefinition, platform-level, no companyId).
 * - list: every DB row + any code-catalogue module not seeded yet (persisted: false), with the number of companies whose
 *   licence includes it (plan / add-on / forced on, not forced off);
 * - create: a new add-on / premium module (core modules exist only in the code catalogue);
 * - update: key immutable (the validator has no `key`), core modules cannot be deactivated nor re-categorised,
 *   dependsOn must name existing modules and create no cycle, price changes push { monthlyCents, yearlyCents,
 *   changedAt, changedBy } (the NEW prices) to priceHistory. A code module without a DB row is inserted from the code
 *   catalogue first (like seed:catalogue).
 * Every mutation: AuditLog (old → new, entity "module", platform company id) + invalidateEntitlements() (catalogue
 * version: every company).
 */
import ConnectDb from "@/db/connectDb";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import {
  CommercialError,
  PLATFORM_AUDIT_COMPANY_ID,
  actorObjectId,
  loadModuleGraph,
  toObjectId,
  type ModuleGraphNode,
} from "@/db/repository/admin-commercial-common";
import { recordAuditLog } from "@/db/repository/audit";
import { catalogueModule, MODULE_CATALOGUE } from "@/lib/modules/catalogue";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import type { CreateModuleInput, UpdateModuleInput } from "@/validators/admin-commercial.schema";

type Actor = { adminId: string; ipAddress?: string | null; now?: Date };

export type ModuleRow = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  category: "core" | "addon" | "premium";
  moduleKeys: string[];
  dependsOn: string[];
  visibility: "public" | "private" | "company_specific";
  allowedCompanyIds: string[];
  isActive: boolean;
  sortOrder: number;
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
  quota: { storageGb: number | null; voiceMinutes: number | null; videoMinutes: number | null; aiTranscriptionMinutes: number | null };
  priceHistory: Array<{ monthlyCents: number | null; yearlyCents: number | null; changedAt: string; changedBy: string | null }>;
  persisted: boolean;
  companiesUsing: number;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LeanModule = Record<string, any>;

const EMPTY_QUOTA = { storageGb: null, voiceMinutes: null, videoMinutes: null, aiTranscriptionMinutes: null };

function codeRowDocument(key: string): LeanModule | null {
  const row = catalogueModule(key);
  if (!row) return null;
  return {
    key: row.key,
    name: row.name,
    description: row.description,
    category: row.category,
    moduleKeys: row.moduleKeys,
    dependsOn: row.dependsOn,
    visibility: "public",
    allowedCompanyIds: [],
    isActive: true,
    sortOrder: row.sortOrder,
    prices: { monthlyCents: null, yearlyCents: null, currency: "EUR" },
    trialDays: 0,
    quota: { ...EMPTY_QUOTA },
    stripeProductId: null,
    stripePriceIds: { monthly: null, yearly: null },
    priceHistory: [],
  };
}

function toRow(doc: LeanModule, persisted: boolean, companiesUsing: number): ModuleRow {
  const code = catalogueModule(doc.key);
  return {
    key: doc.key,
    name: { en: doc.name?.en ?? "", fr: doc.name?.fr ?? "" },
    description: { en: doc.description?.en ?? "", fr: doc.description?.fr ?? "" },
    // The code decides what is core (same rule as the entitlement resolver).
    category: code?.category === "core" ? "core" : doc.category === "core" ? "addon" : doc.category,
    moduleKeys: [...(doc.moduleKeys ?? [])],
    dependsOn: [...(doc.dependsOn ?? [])],
    visibility: doc.visibility ?? "public",
    allowedCompanyIds: (doc.allowedCompanyIds ?? []).map(String),
    isActive: doc.isActive ?? true,
    sortOrder: doc.sortOrder ?? 0,
    prices: { monthlyCents: doc.prices?.monthlyCents ?? null, yearlyCents: doc.prices?.yearlyCents ?? null, currency: doc.prices?.currency ?? "EUR" },
    trialDays: doc.trialDays ?? 0,
    quota: { ...EMPTY_QUOTA, ...(doc.quota ?? {}) },
    priceHistory: (doc.priceHistory ?? []).map((entry: LeanModule) => ({
      monthlyCents: entry.monthlyCents ?? null,
      yearlyCents: entry.yearlyCents ?? null,
      changedAt: new Date(entry.changedAt).toISOString(),
      changedBy: entry.changedBy ? String(entry.changedBy) : null,
    })),
    persisted,
    companiesUsing,
  };
}

/** Companies whose licence includes each module (plan / add-on / forced on, and not forced off). */
export async function countCompaniesUsingModules(): Promise<Map<string, number>> {
  const [plans, subscriptions] = await Promise.all([
    Plan.find({}).select("key includedModuleKeys").lean<Array<{ key: string; includedModuleKeys?: string[] }>>(),
    CompanySubscription.find({})
      .select("planKey addons.moduleKey overrides.moduleKey overrides.enabled")
      .lean<Array<{ planKey?: string | null; addons?: Array<{ moduleKey: string }>; overrides?: Array<{ moduleKey: string; enabled: boolean }> }>>(),
  ]);
  const planModules = new Map(plans.map((plan) => [plan.key, new Set(plan.includedModuleKeys ?? [])]));
  const counts = new Map<string, number>();
  for (const subscription of subscriptions) {
    const keys = new Set<string>(subscription.planKey ? [...(planModules.get(subscription.planKey) ?? [])] : []);
    for (const addon of subscription.addons ?? []) keys.add(addon.moduleKey);
    for (const override of subscription.overrides ?? []) {
      if (override.enabled) keys.add(override.moduleKey);
      else keys.delete(override.moduleKey);
    }
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export async function listModules(): Promise<ModuleRow[]> {
  await ConnectDb();
  const [docs, counts] = await Promise.all([ModuleDefinition.find({}).sort({ sortOrder: 1, key: 1 }).lean<LeanModule[]>(), countCompaniesUsingModules()]);
  const seen = new Set(docs.map((doc) => doc.key as string));
  const rows = docs.map((doc) => toRow(doc, true, counts.get(doc.key) ?? 0));
  for (const code of MODULE_CATALOGUE) {
    if (!seen.has(code.key)) rows.push(toRow(codeRowDocument(code.key)!, false, counts.get(code.key) ?? 0));
  }
  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key));
}

export async function getModule(key: string): Promise<ModuleRow | null> {
  await ConnectDb();
  const doc = await ModuleDefinition.findOne({ key }).lean<LeanModule | null>();
  const counts = await countCompaniesUsingModules();
  if (doc) return toRow(doc, true, counts.get(key) ?? 0);
  const code = codeRowDocument(key);
  return code ? toRow(code, false, counts.get(key) ?? 0) : null;
}

/** The first cycle reachable in the graph (list of keys, first = last), or null. Pure. */
export function findDependencyCycle(graph: Map<string, { dependsOn: string[] }>): string[] | null {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (key: string): string[] | null => {
    const mark = state.get(key);
    if (mark === "done") return null;
    if (mark === "visiting") return [...stack.slice(stack.indexOf(key)), key];
    state.set(key, "visiting");
    stack.push(key);
    for (const dependency of graph.get(key)?.dependsOn ?? []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(key, "done");
    return null;
  };
  for (const key of graph.keys()) {
    const cycle = visit(key);
    if (cycle) return cycle;
  }
  return null;
}

function assertDependencies(graph: Map<string, ModuleGraphNode>, key: string, dependsOn: string[]): void {
  if (dependsOn.includes(key)) throw new CommercialError(409, "adminCommercial.errors.selfDependency");
  for (const dependency of dependsOn) {
    if (!graph.has(dependency)) throw new CommercialError(400, "adminCommercial.errors.unknownDependency", { moduleKey: dependency });
  }
  const next = new Map(graph);
  const node = next.get(key);
  next.set(key, { key, category: node?.category ?? "addon", isActive: node?.isActive ?? true, dependsOn });
  const cycle = findDependencyCycle(next);
  if (cycle) throw new CommercialError(409, "adminCommercial.errors.dependencyCycle", { cycle });
}

function auditSnapshot(doc: LeanModule | null): Record<string, unknown> | null {
  if (!doc) return null;
  return {
    key: doc.key,
    name: doc.name,
    description: doc.description,
    category: doc.category,
    dependsOn: doc.dependsOn ?? [],
    visibility: doc.visibility,
    allowedCompanyIds: (doc.allowedCompanyIds ?? []).map(String),
    isActive: doc.isActive,
    sortOrder: doc.sortOrder,
    prices: doc.prices ? { monthlyCents: doc.prices.monthlyCents ?? null, yearlyCents: doc.prices.yearlyCents ?? null, currency: doc.prices.currency ?? "EUR" } : null,
    trialDays: doc.trialDays,
    quota: doc.quota ?? null,
  };
}

async function audit(action: "created" | "updated" | "deactivated" | "activated", key: string, before: LeanModule | null, after: LeanModule | null, actor: Actor) {
  await recordAuditLog({
    entityType: "module",
    entityId: key,
    companyId: PLATFORM_AUDIT_COMPANY_ID,
    action,
    performedBy: actor.adminId,
    fieldName: "moduleDefinition",
    oldValue: auditSnapshot(before),
    newValue: auditSnapshot(after),
    ipAddress: actor.ipAddress ?? null,
    source: "api",
  });
}

export async function createModule(input: CreateModuleInput, actor: Actor): Promise<ModuleRow> {
  await ConnectDb();
  const now = actor.now ?? new Date();
  const graph = await loadModuleGraph();
  if (graph.has(input.key)) throw new CommercialError(409, "adminCommercial.errors.moduleExists");
  assertDependencies(graph, input.key, input.dependsOn ?? []);
  const prices = { monthlyCents: input.prices?.monthlyCents ?? null, yearlyCents: input.prices?.yearlyCents ?? null, currency: "EUR" };
  const hasPrice = prices.monthlyCents !== null || prices.yearlyCents !== null;
  let created: LeanModule;
  try {
    const doc = await ModuleDefinition.create({
      key: input.key,
      name: input.name,
      description: input.description ?? { en: "", fr: "" },
      category: input.category,
      moduleKeys: [],
      dependsOn: input.dependsOn ?? [],
      visibility: input.visibility ?? "public",
      allowedCompanyIds: (input.allowedCompanyIds ?? []).map(toObjectId),
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 1000,
      prices,
      trialDays: input.trialDays ?? 0,
      quota: { ...EMPTY_QUOTA, ...(input.quota ?? {}) },
      priceHistory: hasPrice ? [{ ...prices, changedAt: now, changedBy: actorObjectId(actor.adminId) }] : [],
    });
    created = doc.toObject();
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) throw new CommercialError(409, "adminCommercial.errors.moduleExists");
    throw error;
  }
  await audit("created", input.key, null, created, actor);
  await invalidateEntitlements();
  return toRow(created, true, 0);
}

export async function updateModule(key: string, input: UpdateModuleInput, actor: Actor): Promise<ModuleRow> {
  await ConnectDb();
  const now = actor.now ?? new Date();
  let before = await ModuleDefinition.findOne({ key }).lean<LeanModule | null>();
  if (!before) {
    const code = codeRowDocument(key);
    if (!code) throw new CommercialError(404, "adminCommercial.errors.moduleNotFound");
    // A code module not seeded yet: insert it from the code catalogue (idempotent upsert, like seed:catalogue).
    await ModuleDefinition.updateOne({ key }, { $setOnInsert: code }, { upsert: true });
    before = await ModuleDefinition.findOne({ key }).lean<LeanModule | null>();
    if (!before) throw new CommercialError(404, "adminCommercial.errors.moduleNotFound");
  }
  const isCore = catalogueModule(key)?.category === "core";
  if (isCore && (input.isActive === false || input.category !== undefined)) throw new CommercialError(409, "adminCommercial.errors.coreModuleLocked");

  if (input.dependsOn) assertDependencies(await loadModuleGraph(), key, input.dependsOn);

  const set: Record<string, unknown> = {};
  if (input.name) set.name = input.name;
  if (input.description) set.description = input.description;
  if (input.category) set.category = input.category;
  if (input.dependsOn) set.dependsOn = input.dependsOn;
  if (input.visibility) set.visibility = input.visibility;
  if (input.allowedCompanyIds) set.allowedCompanyIds = input.allowedCompanyIds.map(toObjectId);
  if (input.isActive !== undefined) set.isActive = input.isActive;
  if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
  if (input.trialDays !== undefined) set.trialDays = input.trialDays;
  if (input.quota) for (const [field, value] of Object.entries(input.quota)) set[`quota.${field}`] = value;

  const update: Record<string, unknown> = {};
  if (input.prices) {
    const current = { monthlyCents: before.prices?.monthlyCents ?? null, yearlyCents: before.prices?.yearlyCents ?? null };
    const next = {
      monthlyCents: input.prices.monthlyCents === undefined ? current.monthlyCents : input.prices.monthlyCents,
      yearlyCents: input.prices.yearlyCents === undefined ? current.yearlyCents : input.prices.yearlyCents,
    };
    set.prices = { ...next, currency: "EUR" };
    if (next.monthlyCents !== current.monthlyCents || next.yearlyCents !== current.yearlyCents) {
      update.$push = { priceHistory: { ...next, changedAt: now, changedBy: actorObjectId(actor.adminId) } };
    }
  }
  // Never $set "quota.x" into a null quota (M05-D41).
  if (input.quota && (!before.quota || typeof before.quota !== "object")) await ModuleDefinition.updateOne({ key, quota: { $not: { $type: "object" } } }, { $set: { quota: { ...EMPTY_QUOTA } } });
  update.$set = set;
  const after = await ModuleDefinition.findOneAndUpdate({ key }, update, { returnDocument: "after" }).lean<LeanModule | null>();
  if (!after) throw new CommercialError(404, "adminCommercial.errors.moduleNotFound");

  const action = input.isActive === false && before.isActive !== false ? "deactivated" : input.isActive === true && before.isActive === false ? "activated" : "updated";
  await audit(action, key, before, after, actor);
  await invalidateEntitlements();
  const counts = await countCompaniesUsingModules();
  return toRow(after, true, counts.get(key) ?? 0);
}
