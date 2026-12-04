/**
 * M09-D2: the seeded subscriptions resolve to EXACTLY the pre-M09 feature flags of Alpha / Beta (and Gamma is
 * suspended), so every existing spec keeps its behaviour; the M09 seed is idempotent and leaves runSeed() untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import { normalizeCompanyFeatureFlags } from "@/lib/company-features";
import { resolveEntitlements, type ModuleDefinitionInput, type PlanInput, type SubscriptionInput } from "@/lib/modules/resolve-entitlements";
import { seedM09 } from "@/scripts/seed-m09";
import { runSeed, type SeedIds } from "@/scripts/seed-test";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let seed: SeedIds;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  seed = await runSeed({ writeIdsFile: false });
  await seedM09();
});
afterAll(async () => {
  await stopMongo();
});

async function resolveFor(companyId: string) {
  const company = await Company.findOne({ _id: companyId }).lean<{ _id: unknown; status: string; deletedAt: Date | null; featureFlags: Record<string, boolean> }>();
  const subscription = await CompanySubscription.findOne({ companyId }).lean<SubscriptionInput & { planKey: string | null }>();
  const plan = subscription?.planKey ? await Plan.findOne({ key: subscription.planKey }).lean<PlanInput>() : null;
  const moduleDefinitions = await ModuleDefinition.find().lean<ModuleDefinitionInput[]>();
  const withSubscription = resolveEntitlements({ company: { id: companyId, ...company! }, subscription, plan, moduleDefinitions, now: new Date() });
  return { company: company!, withSubscription: withSubscription! };
}

describe("M09-D2 seeded subscriptions", () => {
  it.each(["alpha", "beta"] as const)("%s resolves to its legacy feature flags exactly", async (key) => {
    const { company, withSubscription } = await resolveFor(seed.companies[key].id);
    expect(withSubscription.source).toBe("subscription");
    expect(withSubscription.featureFlags).toEqual(normalizeCompanyFeatureFlags(company.featureFlags));
  });

  it("Alpha is on plan business with construction from the plan and industryKey construction; Beta keeps construction off", async () => {
    const alpha = await resolveFor(seed.companies.alpha.id);
    expect(alpha.withSubscription.planKey).toBe("business");
    expect(alpha.withSubscription.modules.construction).toMatchObject({ entitled: true, reason: "plan" });
    expect((await Company.findOne({ _id: seed.companies.alpha.id }).lean<{ industryKey: string }>())?.industryKey).toBe("construction");
    const beta = await resolveFor(seed.companies.beta.id);
    expect(beta.withSubscription.planKey).toBe("starter");
    expect(beta.withSubscription.modules.construction).toMatchObject({ entitled: false, reason: "not_included" });
    expect(beta.withSubscription.modules.businessCenter).toMatchObject({ entitled: true, reason: "override" });
  });

  it("seeded limits never block the shared suites (1,000 users / 1,000 GB)", async () => {
    expect((await resolveFor(seed.companies.alpha.id)).withSubscription.limits).toEqual({ maxUsers: 1000, storageGb: 1000 });
    expect((await resolveFor(seed.companies.beta.id)).withSubscription.limits).toEqual({ maxUsers: 1000, storageGb: 1000 });
  });

  it("Gamma is suspended", async () => {
    expect((await resolveFor(seed.companies.gamma.id)).withSubscription).toMatchObject({ suspended: true, status: "suspended" });
  });

  it("is idempotent: a second run creates nothing and changes no subscription", async () => {
    const before = JSON.stringify(await CompanySubscription.find().sort({ companyId: 1 }).lean());
    await seedM09();
    expect(await CompanySubscription.countDocuments()).toBe(3);
    expect(JSON.stringify(await CompanySubscription.find().sort({ companyId: 1 }).lean())).toBe(before);
  });
});
