/**
 * M09 test seed (M09 §7 "Seed extension"), run AFTER runSeed() and the M08 golden seed by tests/setup/test-server.ts
 * and `npm run seed:test`; runSeed() itself is unchanged so tests/integration/seed.test.ts keeps its exact counts.
 *
 * - the module catalogue and the starter / pro / business plans (seed:catalogue, idempotent);
 * - the six industry templates (scripts/seed-industry-templates.ts, idempotent; M09/B6);
 * - M09-D2: subscriptions that resolve to EXACTLY the pre-M09 feature flags of the seeded companies, so every
 *   existing spec keeps the behaviour it was written for:
 *     Alpha = plan business (construction on), industryKey "construction" (the template is NOT applied: the seeded
 *             custom fields / workflows / terminology stay as M02–M08 tests expect);
 *     Beta  = plan starter + overrides ON for the pre-M09 flags starter lacks (financialDashboard, accountantPortal,
 *             customFields, workflows, businessCenter) → construction stays off;
 *     Gamma = suspended subscription (the company is suspended too).
 *   Delta Chantiers (M08 golden) keeps NO subscription: the legacy fallback (M09-D4) stays exercised on every server.
 * - M09-D9: Alpha / Beta get extra users / storage up to 1,000 users and 1,000 GB so the plan limits never block the
 *   shared single-server suites (the limit 409s are proven on companies the specs create themselves); the M06
 *   Company.quotas (10 GB) stay the binding storage quota as before.
 * Ids (plan keys, subscription ids) under `m09` in tests/.seed-ids.json.
 */
import { promises as fs } from "fs";

import mongoose from "mongoose";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { seedObjectId } from "@/tests/setup/factories";

export type M09SeedIds = {
  plans: { starter: string; pro: string; business: string };
  subscriptions: { alpha: string; beta: string; gamma: string };
  industryKey: { alpha: string };
};

const SEED_REASON = "seed: pre-M09 feature flags (M09-D2)";
const SEED_AT = new Date("2026-12-01T00:00:00.000Z");

type SeedSubscription = {
  key: "alpha" | "beta" | "gamma";
  planKey: string;
  status: "active" | "suspended";
  overrides: string[];
  extraUsers: number;
  extraStorageGb: number;
};

const SUBSCRIPTIONS: SeedSubscription[] = [
  { key: "alpha", planKey: "business", status: "active", overrides: [], extraUsers: 970, extraStorageGb: 900 },
  {
    key: "beta",
    planKey: "starter",
    status: "active",
    overrides: ["financialDashboard", "accountantPortal", "customFields", "workflows", "businessCenter"],
    extraUsers: 997,
    extraStorageGb: 995,
  },
  { key: "gamma", planKey: "starter", status: "suspended", overrides: [], extraUsers: 0, extraStorageGb: 0 },
];

export async function seedM09(): Promise<M09SeedIds> {
  await seedModulesAndPlans();
  // M09/B6: the six published industry templates (idempotent, admin edits survive).
  await seedIndustryTemplates();

  const subscriptionIds = {} as M09SeedIds["subscriptions"];
  for (const row of SUBSCRIPTIONS) {
    const companyId = seedObjectId(`company:${row.key}`);
    const _id = seedObjectId(`subscription:${row.key}`);
    // Insert only when missing: a matched row is never touched (not even updatedAt).
    if (!(await CompanySubscription.exists({ companyId }))) {
      await CompanySubscription.create({
        _id,
        companyId,
        planKey: row.planKey,
        billingCycle: "custom",
        status: row.status,
        source: "manual",
        addons: [],
        extraUsers: row.extraUsers,
        extraStorageGb: row.extraStorageGb,
        overrides: row.overrides.map((moduleKey) => ({ moduleKey, enabled: true, reason: SEED_REASON, setBy: null, setAt: SEED_AT })),
        hiddenModuleKeys: [],
        graceDays: 14,
        suspendedAt: row.status === "suspended" ? SEED_AT : null,
        history: [{ at: SEED_AT, by: null, action: "seeded", from: null, to: { planKey: row.planKey, status: row.status } }],
      });
    }
    const saved = await CompanySubscription.findOne({ companyId }).select("_id").lean<{ _id: mongoose.Types.ObjectId } | null>();
    subscriptionIds[row.key] = String(saved?._id ?? _id);
  }
  await Company.updateOne({ _id: seedObjectId("company:alpha"), industryKey: { $in: [null, undefined] } }, { $set: { industryKey: "construction" } }, { timestamps: false });

  return {
    plans: { starter: "starter", pro: "pro", business: "business" },
    subscriptions: subscriptionIds,
    industryKey: { alpha: "construction" },
  };
}

/** Seeds M09 and writes the ids under `m09` in the seed ids file (after runSeed + the M08 golden seed). */
export async function runM09Seed(seedIdsPath: string): Promise<M09SeedIds> {
  const ids = await seedM09();
  const current = JSON.parse(await fs.readFile(seedIdsPath, "utf8")) as Record<string, unknown>;
  await fs.writeFile(seedIdsPath, `${JSON.stringify({ ...current, m09: ids }, null, 2)}\n`);
  return ids;
}
