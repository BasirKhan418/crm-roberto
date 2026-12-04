/**
 * M09/B1: `seed:catalogue` (scripts/seed-modules-and-plans.ts) is idempotent: the first run inserts every catalogue
 * module and the three plans, a second run changes nothing, and a Super Admin's edits (prices, names, visibility,
 * plan modules / limits) survive a re-run; only the technical moduleKeys mapping is refreshed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import { DEFAULT_PLANS, MODULE_CATALOGUE } from "@/lib/modules/catalogue";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
});

describe("M09/B1 seed:catalogue", () => {
  it("inserts every catalogue module and the three plans with null prices and 14 trial days", async () => {
    const result = await seedModulesAndPlans();
    expect(result.modules).toEqual({ inserted: MODULE_CATALOGUE.length, matched: 0 });
    expect(result.plans).toEqual({ inserted: 3, matched: 0 });
    const modules = await ModuleDefinition.find().sort({ sortOrder: 1 }).lean<Array<Record<string, unknown>>>();
    expect(modules.map((row) => row.key)).toEqual(MODULE_CATALOGUE.map((row) => row.key));
    expect(modules.find((row) => row.key === "construction")).toMatchObject({ category: "premium", dependsOn: ["businessCenter"], visibility: "public", isActive: true, prices: { monthlyCents: null, yearlyCents: null, currency: "EUR" } });
    const plans = await Plan.find().sort({ sortOrder: 1 }).lean<Array<Record<string, unknown>>>();
    expect(plans.map((plan) => [plan.key, plan.limits, plan.trialDays])).toEqual(DEFAULT_PLANS.map((plan) => [plan.key, plan.limits, 14]));
    expect(plans.every((plan) => (plan.prices as { monthlyCents: unknown }).monthlyCents === null)).toBe(true);
  });

  it("a second run changes nothing (no insert, no modification, same documents)", async () => {
    await seedModulesAndPlans();
    const before = JSON.stringify(await ModuleDefinition.find().sort({ key: 1 }).select("-updatedAt").lean());
    const plansBefore = JSON.stringify(await Plan.find().sort({ key: 1 }).select("-updatedAt").lean());
    const second = await seedModulesAndPlans();
    expect(second.modules).toEqual({ inserted: 0, matched: MODULE_CATALOGUE.length });
    expect(second.plans).toEqual({ inserted: 0, matched: 3 });
    expect(JSON.stringify(await ModuleDefinition.find().sort({ key: 1 }).select("-updatedAt").lean())).toBe(before);
    expect(JSON.stringify(await Plan.find().sort({ key: 1 }).select("-updatedAt").lean())).toBe(plansBefore);
  });

  it("keeps a Super Admin's edited prices, names and plan settings on a re-run", async () => {
    await seedModulesAndPlans();
    await ModuleDefinition.updateOne({ key: "construction" }, { $set: { "prices.monthlyCents": 4900, "name.fr": "Chantier+", visibility: "private" } });
    await Plan.updateOne({ key: "pro" }, { $set: { "prices.yearlyCents": 99000, includedModuleKeys: ["expenses"], "limits.maxUsers": 12 } });
    await seedModulesAndPlans();
    expect(await ModuleDefinition.findOne({ key: "construction" }).lean()).toMatchObject({ prices: { monthlyCents: 4900 }, name: { fr: "Chantier+" }, visibility: "private" });
    expect(await Plan.findOne({ key: "pro" }).lean()).toMatchObject({ prices: { yearlyCents: 99000 }, includedModuleKeys: ["expenses"], limits: { maxUsers: 12 } });
  });

  it("refreshes only the technical moduleKeys mapping", async () => {
    await seedModulesAndPlans();
    await ModuleDefinition.updateOne({ key: "construction" }, { $set: { moduleKeys: ["tenders"] } });
    await seedModulesAndPlans();
    const row = await ModuleDefinition.findOne({ key: "construction" }).lean<{ moduleKeys: string[] }>();
    expect(row?.moduleKeys).toEqual(MODULE_CATALOGUE.find((entry) => entry.key === "construction")?.moduleKeys);
  });
});
