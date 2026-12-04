/**
 * M09/B4: Super Admin plans (Plan, platform-level, no companyId).
 * - list / get with the number of companies on each plan (CompanySubscription.planKey);
 * - create / update: includedModuleKeys must name existing, non-core modules (core is implied); price changes push the
 *   NEW prices to priceHistory; key immutable;
 * - delete = isActive false, ONLY when no company uses the plan; otherwise 409 { message planInUse, count }.
 * Every mutation: AuditLog (old → new, entity "plan", platform company id) + invalidateEntitlements() (every company:
 * a plan's modules / limits feed every subscription on it).
 */
import ConnectDb from "@/db/connectDb";
import CompanySubscription from "@/db/models/CompanySubscription";
import Plan from "@/db/models/Plan";
import {
  CommercialError,
  PLATFORM_AUDIT_COMPANY_ID,
  actorObjectId,
  assertSellableModuleKeys,
  loadModuleGraph,
  toObjectId,
} from "@/db/repository/admin-commercial-common";
import { recordAuditLog } from "@/db/repository/audit";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import type { CreatePlanInput, UpdatePlanInput } from "@/validators/admin-commercial.schema";

type Actor = { adminId: string; ipAddress?: string | null; now?: Date };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LeanPlan = Record<string, any>;

export type PlanRow = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  includedModuleKeys: string[];
  limits: { maxUsers: number | null; storageGb: number | null };
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
  visibility: "public" | "private" | "company_specific";
  allowedCompanyIds: string[];
  isActive: boolean;
  sortOrder: number;
  highlight: boolean;
  priceHistory: Array<{ monthlyCents: number | null; yearlyCents: number | null; changedAt: string; changedBy: string | null }>;
  companiesUsing: number;
};

function toRow(doc: LeanPlan, companiesUsing: number): PlanRow {
  return {
    key: doc.key,
    name: { en: doc.name?.en ?? "", fr: doc.name?.fr ?? "" },
    description: { en: doc.description?.en ?? "", fr: doc.description?.fr ?? "" },
    includedModuleKeys: [...(doc.includedModuleKeys ?? [])],
    limits: { maxUsers: doc.limits?.maxUsers ?? null, storageGb: doc.limits?.storageGb ?? null },
    prices: { monthlyCents: doc.prices?.monthlyCents ?? null, yearlyCents: doc.prices?.yearlyCents ?? null, currency: doc.prices?.currency ?? "EUR" },
    trialDays: doc.trialDays ?? 0,
    visibility: doc.visibility ?? "public",
    allowedCompanyIds: (doc.allowedCompanyIds ?? []).map(String),
    isActive: doc.isActive ?? true,
    sortOrder: doc.sortOrder ?? 0,
    highlight: doc.highlight ?? false,
    priceHistory: (doc.priceHistory ?? []).map((entry: LeanPlan) => ({
      monthlyCents: entry.monthlyCents ?? null,
      yearlyCents: entry.yearlyCents ?? null,
      changedAt: new Date(entry.changedAt).toISOString(),
      changedBy: entry.changedBy ? String(entry.changedBy) : null,
    })),
    companiesUsing,
  };
}

async function countCompaniesPerPlan(): Promise<Map<string, number>> {
  const rows = await CompanySubscription.aggregate<{ _id: string; count: number }>([
    { $match: { planKey: { $type: "string" } } },
    { $group: { _id: "$planKey", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [row._id, row.count]));
}

export async function countCompaniesOnPlan(key: string): Promise<number> {
  await ConnectDb();
  return CompanySubscription.countDocuments({ planKey: key });
}

export async function listPlans(): Promise<PlanRow[]> {
  await ConnectDb();
  const [docs, counts] = await Promise.all([Plan.find({}).sort({ sortOrder: 1, key: 1 }).lean<LeanPlan[]>(), countCompaniesPerPlan()]);
  return docs.map((doc) => toRow(doc, counts.get(doc.key) ?? 0));
}

export async function getPlan(key: string): Promise<PlanRow | null> {
  await ConnectDb();
  const doc = await Plan.findOne({ key }).lean<LeanPlan | null>();
  return doc ? toRow(doc, await countCompaniesOnPlan(key)) : null;
}

function auditSnapshot(doc: LeanPlan | null): Record<string, unknown> | null {
  if (!doc) return null;
  return {
    key: doc.key,
    name: doc.name,
    description: doc.description,
    includedModuleKeys: doc.includedModuleKeys ?? [],
    limits: doc.limits ?? null,
    prices: doc.prices ? { monthlyCents: doc.prices.monthlyCents ?? null, yearlyCents: doc.prices.yearlyCents ?? null, currency: doc.prices.currency ?? "EUR" } : null,
    trialDays: doc.trialDays,
    visibility: doc.visibility,
    allowedCompanyIds: (doc.allowedCompanyIds ?? []).map(String),
    isActive: doc.isActive,
    sortOrder: doc.sortOrder,
    highlight: doc.highlight,
  };
}

async function audit(action: "created" | "updated" | "deactivated" | "activated", key: string, before: LeanPlan | null, after: LeanPlan | null, actor: Actor) {
  await recordAuditLog({
    entityType: "plan",
    entityId: key,
    companyId: PLATFORM_AUDIT_COMPANY_ID,
    action,
    performedBy: actor.adminId,
    fieldName: "plan",
    oldValue: auditSnapshot(before),
    newValue: auditSnapshot(after),
    ipAddress: actor.ipAddress ?? null,
    source: "api",
  });
}

export async function createPlan(input: CreatePlanInput, actor: Actor): Promise<PlanRow> {
  await ConnectDb();
  const now = actor.now ?? new Date();
  assertSellableModuleKeys(await loadModuleGraph(), input.includedModuleKeys ?? []);
  if (await Plan.exists({ key: input.key })) throw new CommercialError(409, "adminCommercial.errors.planExists");
  const prices = { monthlyCents: input.prices?.monthlyCents ?? null, yearlyCents: input.prices?.yearlyCents ?? null, currency: "EUR" };
  const hasPrice = prices.monthlyCents !== null || prices.yearlyCents !== null;
  let created: LeanPlan;
  try {
    const doc = await Plan.create({
      key: input.key,
      name: input.name,
      description: input.description ?? { en: "", fr: "" },
      includedModuleKeys: [...new Set(input.includedModuleKeys ?? [])],
      limits: { maxUsers: input.limits?.maxUsers ?? null, storageGb: input.limits?.storageGb ?? null },
      prices,
      trialDays: input.trialDays ?? 14,
      visibility: input.visibility ?? "public",
      allowedCompanyIds: (input.allowedCompanyIds ?? []).map(toObjectId),
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 1000,
      highlight: input.highlight ?? false,
      priceHistory: hasPrice ? [{ ...prices, changedAt: now, changedBy: actorObjectId(actor.adminId) }] : [],
    });
    created = doc.toObject();
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) throw new CommercialError(409, "adminCommercial.errors.planExists");
    throw error;
  }
  await audit("created", input.key, null, created, actor);
  await invalidateEntitlements();
  return toRow(created, 0);
}

export async function updatePlan(key: string, input: UpdatePlanInput, actor: Actor): Promise<PlanRow> {
  await ConnectDb();
  const now = actor.now ?? new Date();
  const before = await Plan.findOne({ key }).lean<LeanPlan | null>();
  if (!before) throw new CommercialError(404, "adminCommercial.errors.planNotFound");
  if (input.includedModuleKeys) assertSellableModuleKeys(await loadModuleGraph(), input.includedModuleKeys);
  if (input.isActive === false) {
    const count = await countCompaniesOnPlan(key);
    if (count > 0) throw new CommercialError(409, "adminCommercial.errors.planInUse", { count });
  }

  const set: Record<string, unknown> = {};
  if (input.name) set.name = input.name;
  if (input.description) set.description = input.description;
  if (input.includedModuleKeys) set.includedModuleKeys = [...new Set(input.includedModuleKeys)];
  if (input.limits) {
    set.limits = {
      maxUsers: input.limits.maxUsers === undefined ? (before.limits?.maxUsers ?? null) : input.limits.maxUsers,
      storageGb: input.limits.storageGb === undefined ? (before.limits?.storageGb ?? null) : input.limits.storageGb,
    };
  }
  if (input.trialDays !== undefined) set.trialDays = input.trialDays;
  if (input.visibility) set.visibility = input.visibility;
  if (input.allowedCompanyIds) set.allowedCompanyIds = input.allowedCompanyIds.map(toObjectId);
  if (input.isActive !== undefined) set.isActive = input.isActive;
  if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
  if (input.highlight !== undefined) set.highlight = input.highlight;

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
  update.$set = set;
  const after = await Plan.findOneAndUpdate({ key }, update, { returnDocument: "after" }).lean<LeanPlan | null>();
  if (!after) throw new CommercialError(404, "adminCommercial.errors.planNotFound");
  const action = input.isActive === false && before.isActive !== false ? "deactivated" : input.isActive === true && before.isActive === false ? "activated" : "updated";
  await audit(action, key, before, after, actor);
  await invalidateEntitlements();
  return toRow(after, await countCompaniesOnPlan(key));
}

/** DELETE = deactivate, only when no company uses the plan (409 with the count otherwise). Idempotent. */
export async function deactivatePlan(key: string, actor: Actor): Promise<PlanRow> {
  await ConnectDb();
  const before = await Plan.findOne({ key }).lean<LeanPlan | null>();
  if (!before) throw new CommercialError(404, "adminCommercial.errors.planNotFound");
  const count = await countCompaniesOnPlan(key);
  if (count > 0) throw new CommercialError(409, "adminCommercial.errors.planInUse", { count });
  if (before.isActive === false) return toRow(before, 0);
  const after = await Plan.findOneAndUpdate({ key, isActive: { $ne: false } }, { $set: { isActive: false } }, { returnDocument: "after" }).lean<LeanPlan | null>();
  if (!after) return toRow({ ...before, isActive: false }, 0);
  await audit("deactivated", key, before, after, actor);
  await invalidateEntitlements();
  return toRow(after, 0);
}
