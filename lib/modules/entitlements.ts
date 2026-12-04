/**
 * M09/B2: entitlements of a company from the DB (single source of truth for module access, M09 §4.5).
 *
 * Lead contract (stable signatures):
 * - loadEntitlementInputs(companyId)   → the resolver inputs (company, subscription, plan, module definitions), lean
 *                                         and projected, UNCACHED; used by the admin preview to resolve a PROPOSED change.
 * - getCompanyEntitlements(companyId)  → resolveEntitlements(inputs) (null = unknown / deleted company).
 * - invalidateEntitlements(companyId?) → bump the company version (no arg = the catalogue version: every company).
 * The pure rules live in lib/modules/resolve-entitlements.ts (lead-owned, 100 % branches).
 *
 * Cache (agent A, M09 §4.5 / B2):
 * - What is cached: the M09 inputs only — { subscription, plan } per company (key ent:<companyId>:<ver>:<catVer>) and
 *   the ModuleDefinition rows (key ent:defs:<catVer>), TTL 300 s. Versions: ent:ver:<companyId> (INCR on every
 *   subscription change) and ent:ver:catalogue (INCR on every plan / module definition change; every company key
 *   embeds it). Invalidation is O(1) (no key scans): older keys become unreachable and expire by their TTL.
 * - What is NOT cached: the Company row (status, deletedAt, legacy featureFlags). It is read fresh (one _id lookup,
 *   or the row the caller already loaded), because many pre-M09 paths write it directly (status, legacy flag
 *   toggles, tests). The resolution itself is pure and runs at call time, so date-based licence rules (trial end,
 *   grace) are never stale.
 * - Store: Redis (utils/otp/connectRedis.ts) when configured and reachable; otherwise an in-process bounded map with
 *   in-process versions (tests, local dev, Redis outage — like the M08 dashboard cache). Never throws: a cache
 *   failure falls back to the database.
 * - Per request: getCompanyEntitlementContext is memoized with React cache() (like loadCompanyForRequest).
 *
 * Batch loader: getManyCompanyEntitlements(companyIds) resolves many companies with a constant number of queries
 * (companies, subscriptions, plans + the cached definitions) for crons and admin lists.
 */
import mongoose from "mongoose";
import { cache } from "react";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import { COMPANY_FEATURE_KEYS, DEFAULT_COMPANY_FEATURE_FLAGS, type CompanyFeatureFlags, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import {
  licenceSummary,
  resolveEntitlements,
  type CompanyEntitlements,
  type CompanyInput,
  type ModuleDefinitionInput,
  type PlanInput,
  type ResolveEntitlementsInput,
  type SubscriptionInput,
} from "@/lib/modules/resolve-entitlements";
import setConnectionRedis from "@/utils/otp/connectRedis";

export type { CompanyEntitlements } from "@/lib/modules/resolve-entitlements";

const SUBSCRIPTION_FIELDS =
  "planKey status addons overrides hiddenModuleKeys extraUsers extraStorageGb trialEndsAt currentPeriodEnd renewalDate graceDays cancelAt";
const DEFINITION_FIELDS = "key category dependsOn visibility allowedCompanyIds isActive quota";
const PLAN_FIELDS = "key includedModuleKeys limits";
const COMPANY_FIELDS = "status deletedAt featureFlags";

export const ENTITLEMENTS_CACHE_TTL_SECONDS = 300;
const MEMORY_MAX_ENTRIES = 2_000;
const REDIS_TIMEOUT_MS = 500;
const WARN_INTERVAL_MS = 60_000;
const CATALOGUE = "catalogue";

export type EntitlementCompanyRow = {
  _id: mongoose.Types.ObjectId;
  status?: string;
  deletedAt?: Date | null;
  featureFlags?: Partial<CompanyFeatureFlags> | Record<string, unknown> | null;
};
type CompanyRow = EntitlementCompanyRow;

function toObjectId(companyId: string | mongoose.Types.ObjectId): mongoose.Types.ObjectId | null {
  if (companyId instanceof mongoose.Types.ObjectId) return companyId;
  return typeof companyId === "string" && /^[a-f0-9]{24}$/i.test(companyId) ? new mongoose.Types.ObjectId(companyId) : null;
}

function companyInputOf(company: CompanyRow): CompanyInput {
  return {
    id: String(company._id),
    status: company.status ?? "active",
    deletedAt: company.deletedAt ?? null,
    featureFlags: (company.featureFlags ?? null) as Partial<CompanyFeatureFlags> | null,
  };
}

/** The resolver inputs of one company (now = the caller's clock). Null when the id is invalid or unknown. UNCACHED. */
export async function loadEntitlementInputs(
  companyId: string | mongoose.Types.ObjectId,
  now: Date = new Date()
): Promise<ResolveEntitlementsInput | null> {
  const _id = toObjectId(companyId);
  if (!_id) return null;
  await ConnectDb();
  const [company, subscription, moduleDefinitions] = await Promise.all([
    Company.findOne({ _id }).select(COMPANY_FIELDS).lean<CompanyRow | null>(),
    CompanySubscription.findOne({ companyId: _id }).select(SUBSCRIPTION_FIELDS).lean<SubscriptionInput | null>(),
    ModuleDefinition.find({}).select(DEFINITION_FIELDS).lean<ModuleDefinitionInput[]>(),
  ]);
  if (!company) return null;
  const plan = subscription?.planKey ? await Plan.findOne({ key: subscription.planKey }).select(PLAN_FIELDS).lean<PlanInput | null>() : null;
  return { company: companyInputOf(company), subscription: subscription ?? null, plan: plan ?? null, moduleDefinitions, now };
}

// ---------------------------------------------------------------------------------------------------------------
// Versioned cache (Redis when reachable, else in-process).
// ---------------------------------------------------------------------------------------------------------------

type MemoryEntry = { value: string; expiresAt: number };
const memory = new Map<string, MemoryEntry>();
const memoryVersions = new Map<string, number>();
let lastWarnAt = 0;

export const entitlementVersionKey = (companyIdOrCatalogue: string) => `ent:ver:${companyIdOrCatalogue}`;

function redisConfigured(): boolean {
  return Boolean(process.env.REDIS_HOST && process.env.REDIS_PASSWORD);
}

function warn(error: unknown) {
  const now = Date.now();
  if (now - lastWarnAt < WARN_INTERVAL_MS) return;
  lastWarnAt = now;
  console.warn("[entitlements cache] Redis unavailable, using the in-process cache", { error: error instanceof Error ? error.message : String(error) });
}

/** Runs `work` on Redis; undefined when Redis is not configured or fails (never throws). */
async function withRedis<T>(work: (redis: ReturnType<typeof setConnectionRedis>) => Promise<T>): Promise<T | undefined> {
  if (!redisConfigured()) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const redis = setConnectionRedis();
    const run = async () => {
      if (redis.status === "wait") await redis.connect();
      return work(redis);
    };
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("redis timeout")), REDIS_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    warn(error);
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type Versions = { store: "r" | "m"; company: string; catalogue: string };

async function versionsOf(companyId: string | null): Promise<Versions> {
  const keys = companyId ? [entitlementVersionKey(companyId), entitlementVersionKey(CATALOGUE)] : [entitlementVersionKey(CATALOGUE)];
  const remote = await withRedis((redis) => redis.mget(...keys));
  if (remote !== undefined) {
    return companyId ? { store: "r", company: remote[0] ?? "0", catalogue: remote[1] ?? "0" } : { store: "r", company: "", catalogue: remote[0] ?? "0" };
  }
  return { store: "m", company: String(companyId ? memoryVersions.get(companyId) ?? 0 : ""), catalogue: String(memoryVersions.get(CATALOGUE) ?? 0) };
}

const partsKey = (companyId: string, v: Versions) => `ent:${companyId}:${v.store}${v.company}:${v.catalogue}`;
const definitionsKey = (v: Versions) => `ent:defs:${v.store}${v.catalogue}`;

function readMemory(key: string, now: number): string | null {
  const entry = memory.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    memory.delete(key);
    return null;
  }
  return entry.value;
}

async function readCache(key: string, store: Versions["store"]): Promise<unknown> {
  try {
    const raw = store === "r" ? await withRedis((redis) => redis.get(key)) : readMemory(key, Date.now());
    return raw ? JSON.parse(raw) : undefined;
  } catch (error) {
    warn(error);
    return undefined;
  }
}

async function writeCache(key: string, store: Versions["store"], value: unknown): Promise<void> {
  try {
    const raw = JSON.stringify(value);
    if (store === "r") {
      await withRedis((redis) => redis.set(key, raw, "EX", ENTITLEMENTS_CACHE_TTL_SECONDS));
      return;
    }
    const now = Date.now();
    if (memory.size >= MEMORY_MAX_ENTRIES) {
      for (const [entryKey, entry] of memory) {
        if (entry.expiresAt <= now || memory.size >= MEMORY_MAX_ENTRIES) memory.delete(entryKey);
        if (memory.size < MEMORY_MAX_ENTRIES) break;
      }
    }
    memory.set(key, { value: raw, expiresAt: now + ENTITLEMENTS_CACHE_TTL_SECONDS * 1000 });
  } catch (error) {
    warn(error);
  }
}

const DATE_FIELDS = ["trialEndsAt", "currentPeriodEnd", "renewalDate", "cancelAt"] as const;

function reviveSubscription(raw: unknown): SubscriptionInput | null {
  if (!raw || typeof raw !== "object") return null;
  const subscription = { ...(raw as Record<string, unknown>) } as Record<string, unknown>;
  for (const field of DATE_FIELDS) {
    const value = subscription[field];
    subscription[field] = typeof value === "string" ? new Date(value) : value instanceof Date ? value : null;
  }
  return subscription as SubscriptionInput;
}

type CachedParts = { subscription: SubscriptionInput | null; plan: PlanInput | null };

let lastLoad: { parts: number; definitions: number } = { parts: 0, definitions: 0 };

async function loadDefinitions(versions?: Versions): Promise<ModuleDefinitionInput[]> {
  const v = versions ?? (await versionsOf(null));
  const cached = await readCache(definitionsKey(v), v.store);
  if (Array.isArray(cached)) return cached as ModuleDefinitionInput[];
  await ConnectDb();
  const rows = await ModuleDefinition.find({}).select(`${DEFINITION_FIELDS} -_id`).lean<ModuleDefinitionInput[]>();
  lastLoad = { ...lastLoad, definitions: lastLoad.definitions + 1 };
  await writeCache(definitionsKey(v), v.store, rows);
  return rows;
}

async function loadParts(companyId: mongoose.Types.ObjectId, versions: Versions): Promise<CachedParts> {
  const key = partsKey(String(companyId), versions);
  const cached = (await readCache(key, versions.store)) as { subscription?: unknown; plan?: PlanInput | null } | undefined;
  if (cached && typeof cached === "object" && "subscription" in cached) {
    return { subscription: reviveSubscription(cached.subscription), plan: cached.plan ?? null };
  }
  await ConnectDb();
  const subscription = await CompanySubscription.findOne({ companyId }).select(`${SUBSCRIPTION_FIELDS} -_id`).lean<SubscriptionInput | null>();
  const plan = subscription?.planKey ? await Plan.findOne({ key: subscription.planKey }).select(`${PLAN_FIELDS} -_id`).lean<PlanInput | null>() : null;
  lastLoad = { ...lastLoad, parts: lastLoad.parts + 1 };
  const parts: CachedParts = { subscription: subscription ?? null, plan: plan ?? null };
  await writeCache(key, versions.store, parts);
  return parts;
}

/**
 * Bumps the entitlement version of one company, or of the catalogue (every company) without an argument. Call it
 * after every CompanySubscription / Plan / ModuleDefinition write. Never throws.
 */
export async function invalidateEntitlements(companyId?: string | mongoose.Types.ObjectId | null): Promise<void> {
  try {
    const id = companyId === undefined || companyId === null ? CATALOGUE : String(companyId);
    if (id !== CATALOGUE && !/^[a-f0-9]{24}$/i.test(id)) return;
    memoryVersions.set(id, (memoryVersions.get(id) ?? 0) + 1);
    const prefix = id === CATALOGUE ? "ent:" : `ent:${id}:`;
    for (const key of memory.keys()) {
      if (key.startsWith(prefix)) memory.delete(key);
    }
    await withRedis((redis) => redis.incr(entitlementVersionKey(id)));
  } catch (error) {
    warn(error);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Resolution.
// ---------------------------------------------------------------------------------------------------------------

export type EntitlementContext = { inputs: ResolveEntitlementsInput; entitlements: CompanyEntitlements };

/**
 * Entitlements of a company whose row the caller already loaded (the authorizer): only the M09 inputs come from the
 * cache. Null when the company is deleted.
 */
export async function entitlementContextForCompany(company: CompanyRow, now: Date = new Date()): Promise<EntitlementContext | null> {
  const versions = await versionsOf(String(company._id));
  const [parts, moduleDefinitions] = await Promise.all([loadParts(company._id, versions), loadDefinitions(versions)]);
  const inputs: ResolveEntitlementsInput = { company: companyInputOf(company), subscription: parts.subscription, plan: parts.plan, moduleDefinitions, now };
  const entitlements = resolveEntitlements(inputs);
  return entitlements ? { inputs, entitlements } : null;
}

/**
 * M09-D12: the resolved feature flags of a company row a direct reader already loaded (public-token flows, jobs).
 * Null when the company is deleted. `suspended` covers Company.status and a suspended subscription;
 * `flagsIgnoringSuspension` is for readers that never looked at the status before M09 (background jobs).
 */
export async function resolvedFeatureFlagsOf(
  company: CompanyRow
): Promise<{ featureFlags: CompanyFeatureFlags; suspended: boolean; flagsIgnoringSuspension: CompanyFeatureFlags } | null> {
  const context = await entitlementContextForCompany(company);
  if (!context) return null;
  return { featureFlags: context.entitlements.featureFlags, suspended: context.entitlements.suspended, flagsIgnoringSuspension: featureFlagsIgnoringSuspension(context) };
}

async function computeContext(companyId: string): Promise<EntitlementContext | null> {
  const _id = toObjectId(companyId);
  if (!_id) return null;
  await ConnectDb();
  const company = await Company.findOne({ _id }).select(COMPANY_FIELDS).lean<CompanyRow | null>();
  if (!company) return null;
  return entitlementContextForCompany(company);
}

/** Memoized per server request (React cache); outside a request it calls through. */
const memoContext = cache(computeContext);

/** Inputs + resolved entitlements (cached inputs, fresh Company row). Null = invalid id / unknown / deleted company. */
export async function getCompanyEntitlementContext(
  companyId: string | mongoose.Types.ObjectId,
  options: { fresh?: boolean } = {}
): Promise<EntitlementContext | null> {
  const id = String(companyId ?? "");
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  return options.fresh ? computeContext(id) : memoContext(id);
}

/** Resolved entitlements of a company (null = unknown / deleted company). Cached (M09 §4.5). */
export async function getCompanyEntitlements(companyId: string | mongoose.Types.ObjectId): Promise<CompanyEntitlements | null> {
  return (await getCompanyEntitlementContext(companyId))?.entitlements ?? null;
}

/**
 * Batch loader: entitlements of many companies with a constant number of queries (companies, subscriptions, plans,
 * cached definitions). `companies` may be passed when the caller already loaded the rows (projection must include
 * status, deletedAt and featureFlags). Unknown / deleted companies are absent from the map.
 */
export async function getManyCompanyEntitlements(
  companyIds: Array<string | mongoose.Types.ObjectId>,
  options: { now?: Date; companies?: CompanyRow[] } = {}
): Promise<Map<string, CompanyEntitlements>> {
  const result = new Map<string, CompanyEntitlements>();
  const ids = [...new Set(companyIds.map((id) => toObjectId(id)).filter((id): id is mongoose.Types.ObjectId => id !== null).map(String))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  if (ids.length === 0) return result;
  await ConnectDb();
  const now = options.now ?? new Date();
  const [companies, subscriptions, moduleDefinitions] = await Promise.all([
    options.companies ? Promise.resolve(options.companies) : Company.find({ _id: { $in: ids } }).select(COMPANY_FIELDS).lean<CompanyRow[]>(),
    CompanySubscription.find({ companyId: { $in: ids } })
      .select(`${SUBSCRIPTION_FIELDS} companyId -_id`)
      .lean<Array<SubscriptionInput & { companyId: mongoose.Types.ObjectId }>>(),
    loadDefinitions(),
  ]);
  const planKeys = [...new Set(subscriptions.map((row) => row.planKey).filter((key): key is string => Boolean(key)))];
  const plans = planKeys.length > 0 ? await Plan.find({ key: { $in: planKeys } }).select(`${PLAN_FIELDS} -_id`).lean<PlanInput[]>() : [];
  const planByKey = new Map(plans.map((plan) => [plan.key, plan]));
  const subscriptionByCompany = new Map(subscriptions.map((row) => [String(row.companyId), row]));
  const wanted = new Set(ids.map(String));
  for (const company of companies) {
    const id = String(company._id);
    if (!wanted.has(id)) continue;
    const subscription = subscriptionByCompany.get(id) ?? null;
    const plan = subscription?.planKey ? planByKey.get(subscription.planKey) ?? null : null;
    const entitlements = resolveEntitlements({ company: companyInputOf(company), subscription, plan, moduleDefinitions, now });
    if (entitlements) result.set(id, entitlements);
  }
  return result;
}

/** Ids of every company that has a CompanySubscription (cron candidate queries add them to their legacy filter). */
export async function subscribedCompanyIds(): Promise<mongoose.Types.ObjectId[]> {
  await ConnectDb();
  return (await CompanySubscription.distinct("companyId")) as mongoose.Types.ObjectId[];
}

/**
 * M09-D12 cron helper: companies matching `filter` that are entitled to `feature`, with their resolved flags.
 * Candidates = the pre-M09 query (legacy flag true, for default-off features) ∪ every company with a subscription;
 * the batch loader then keeps only the entitled ones (a subscription override really switches the module for
 * crons too). `select` lists the extra Company fields the caller needs.
 */
export async function findCompaniesWithFeature<T extends Record<string, unknown>>(params: {
  feature: CompanyFeatureKey;
  filter: Record<string, unknown>;
  select?: string;
  now?: Date;
}): Promise<Array<{ company: T & EntitlementCompanyRow; featureFlags: CompanyFeatureFlags }>> {
  await ConnectDb();
  const query: Record<string, unknown> = { ...params.filter };
  if (DEFAULT_COMPANY_FEATURE_FLAGS[params.feature] === false && params.feature !== "aiTenderImport") {
    query.$or = [{ [`featureFlags.${params.feature}`]: true }, { _id: { $in: await subscribedCompanyIds() } }];
  }
  const rows = await Company.find(query)
    .select(`${params.select ?? ""} ${COMPANY_FIELDS}`.trim())
    .lean<Array<T & EntitlementCompanyRow>>();
  const entitlements = await getManyCompanyEntitlements(
    rows.map((row) => row._id),
    { companies: rows, now: params.now }
  );
  const result: Array<{ company: T & EntitlementCompanyRow; featureFlags: CompanyFeatureFlags }> = [];
  for (const row of rows) {
    const resolved = entitlements.get(String(row._id));
    if (resolved && !resolved.suspended && resolved.featureFlags[params.feature]) result.push({ company: row, featureFlags: resolved.featureFlags });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Views of the entitlements used by the backward-compatible outputs.
// ---------------------------------------------------------------------------------------------------------------

/**
 * Feature flags as if the company were not suspended (suspension is reported separately as `status`, exactly as
 * getCompanyFeatureFlags did before M09: a suspended company still reported its flags).
 */
export function featureFlagsIgnoringSuspension(context: EntitlementContext): CompanyFeatureFlags {
  if (!context.entitlements.suspended) return context.entitlements.featureFlags;
  const { inputs } = context;
  const company = inputs.company ? { ...inputs.company, status: "active" } : null;
  const subscription = inputs.subscription ? { ...inputs.subscription, status: "active" as const } : null;
  return resolveEntitlements({ ...inputs, company, subscription })?.featureFlags ?? context.entitlements.featureFlags;
}

/**
 * The Super Admin's "configured" flags (M09-D1 admin GET / quotas / list, and the legacy-toggle translation): the
 * licence configuration (plan, add-ons, overrides, visibility, retired modules) WITHOUT the transient licence state
 * (suspension, trial / grace expiry), and a module blocked only by a dependency shows its own setting (pre-M09 a
 * flag such as voiceMessages could be on while construction was off). A company without a subscription shows its
 * legacy flags exactly.
 */
export function configuredFeatureFlags(inputs: ResolveEntitlementsInput): CompanyFeatureFlags | null {
  const company = inputs.company ? { ...inputs.company, status: "active" } : null;
  const subscription = inputs.subscription ? { ...inputs.subscription, status: "active" as const } : null;
  const resolved = resolveEntitlements({ ...inputs, company, subscription });
  if (!resolved) return null;
  if (resolved.source === "legacy") return resolved.featureFlags;
  const flags = {} as CompanyFeatureFlags;
  for (const key of COMPANY_FEATURE_KEYS) {
    const entry = resolved.modules[key];
    flags[key] = entry?.entitled === true || entry?.reason === "dependency";
  }
  return flags;
}

/** What the authorizer and checkMe expose besides featureFlags. */
export function entitlementsSummary(entitlements: CompanyEntitlements) {
  return {
    modules: entitlements.modules,
    limits: entitlements.limits,
    hiddenModuleKeys: entitlements.hiddenModuleKeys,
    licence: licenceSummary(entitlements),
  };
}
export type EntitlementsSummary = ReturnType<typeof entitlementsSummary>;

/** Test helpers (in-process store). */
export function memoryEntitlementVersion(companyIdOrCatalogue: string): number {
  return memoryVersions.get(companyIdOrCatalogue) ?? 0;
}
export function entitlementLoadCounts(): { parts: number; definitions: number } {
  return { ...lastLoad };
}
