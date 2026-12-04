/**
 * M09/B2 (agent A): the entitlements cache of lib/modules/entitlements.ts (M09 §4.5).
 * Second call served from the cache; invalidateEntitlements(companyId) / invalidateEntitlements() (catalogue)
 * → recomputed; the Company row is always fresh; Redis down → still correct; the batch loader uses a constant
 * number of queries; T7 micro-benchmark (cached ≤ 5 ms in-process, uncached ≤ 50 ms).
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import Plan from "@/db/models/Plan";
import {
  entitlementLoadCounts,
  getCompanyEntitlementContext,
  getManyCompanyEntitlements,
  invalidateEntitlements,
  memoryEntitlementVersion,
} from "@/lib/modules/entitlements";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let companyId: mongoose.Types.ObjectId;
const ENV_KEYS = ["REDIS_HOST", "REDIS_PORT", "REDIS_PASSWORD", "REDIS_USER"] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

const fresh = (id: mongoose.Types.ObjectId) => getCompanyEntitlementContext(id, { fresh: true }).then((context) => context?.entitlements ?? null);

beforeAll(async () => {
  await startMongo();
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  await invalidateEntitlements();
  const company = await makeCompany({ name: "Cache Co" });
  companyId = company._id;
  await CompanySubscription.create({ companyId, planKey: "starter", status: "active" });
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("entitlements cache", () => {
  it("serves the second call from the cache (no subscription / definitions reload)", async () => {
    const first = await fresh(companyId);
    expect(first?.planKey).toBe("starter");
    const loads = entitlementLoadCounts();
    const second = await fresh(companyId);
    expect(second).toEqual(first);
    expect(entitlementLoadCounts()).toEqual(loads);
  });

  it("a direct subscription write stays invisible until invalidateEntitlements(companyId), then is recomputed", async () => {
    expect((await fresh(companyId))?.featureFlags.construction).toBe(false);
    await CompanySubscription.updateOne({ companyId }, { $set: { planKey: "business" } });
    expect((await fresh(companyId))?.planKey).toBe("starter"); // cached (proves the cache is used)
    const before = memoryEntitlementVersion(String(companyId));
    await invalidateEntitlements(companyId);
    expect(memoryEntitlementVersion(String(companyId))).toBe(before + 1);
    const after = await fresh(companyId);
    expect(after?.planKey).toBe("business");
    expect(after?.featureFlags.construction).toBe(true);
  });

  it("invalidateEntitlements() (catalogue) recomputes plans and module definitions for every company", async () => {
    const other = (await makeCompany({ name: "Other" }))._id;
    await CompanySubscription.create({ companyId: other, planKey: "starter", status: "active" });
    expect((await fresh(companyId))?.featureFlags.tickets).toBe(true);
    expect((await fresh(other))?.featureFlags.tickets).toBe(true);
    await Plan.updateOne({ key: "starter" }, { $pull: { includedModuleKeys: "tickets" } });
    expect((await fresh(companyId))?.featureFlags.tickets).toBe(true); // still cached
    await invalidateEntitlements();
    expect((await fresh(companyId))?.featureFlags.tickets).toBe(false);
    expect((await fresh(other))?.featureFlags.tickets).toBe(false);
    // A retired module definition is picked up after the catalogue bump too.
    await mongoose.connection.db!.collection("moduledefinitions").updateOne({ key: "expenses" }, { $set: { isActive: false } });
    await invalidateEntitlements();
    expect((await fresh(companyId))?.modules.expenses).toMatchObject({ entitled: false, reason: "retired" });
  });

  it("the Company row is never cached: status and legacy flags are seen at once", async () => {
    await fresh(companyId);
    await Company.updateOne({ _id: companyId }, { $set: { status: "suspended" } });
    expect((await fresh(companyId))?.suspended).toBe(true);
    await Company.updateOne({ _id: companyId }, { $set: { status: "active", deletedAt: new Date() } });
    expect(await fresh(companyId)).toBeNull();
    const legacy = (await makeCompany({ name: "Legacy", featureFlags: { construction: false, businessCenter: true } }))._id;
    expect((await fresh(legacy))?.featureFlags.construction).toBe(false);
    await Company.updateOne({ _id: legacy }, { $set: { "featureFlags.construction": true } });
    expect((await fresh(legacy))?.featureFlags.construction).toBe(true);
  });

  it("Redis down (configured but unreachable) → still correct, never throws; invalidation still works", async () => {
    process.env.REDIS_HOST = "127.0.0.1";
    process.env.REDIS_PORT = "6399"; // nothing listens there
    process.env.REDIS_PASSWORD = "unused";
    process.env.REDIS_USER = "default";
    expect((await fresh(companyId))?.planKey).toBe("starter");
    await CompanySubscription.updateOne({ companyId }, { $set: { planKey: "pro" } });
    await expect(invalidateEntitlements(companyId)).resolves.toBeUndefined();
    expect((await fresh(companyId))?.planKey).toBe("pro");
    await expect(invalidateEntitlements("not-an-id")).resolves.toBeUndefined();
  }, 30_000);

  it("batch loader: constant number of queries whatever the company count", async () => {
    const ids: mongoose.Types.ObjectId[] = [companyId];
    for (let index = 0; index < 12; index += 1) {
      const id = (await makeCompany({ name: `Batch ${index}` }))._id;
      ids.push(id);
      if (index % 2 === 0) await CompanySubscription.create({ companyId: id, planKey: index % 4 === 0 ? "pro" : "business", status: "active" });
    }
    await getManyCompanyEntitlements(ids.slice(0, 1)); // warm the cached module definitions
    const queries: string[] = [];
    mongoose.set("debug", (collection: string) => {
      queries.push(collection);
    });
    try {
      await getManyCompanyEntitlements(ids.slice(0, 2));
      const small = queries.length;
      queries.length = 0;
      const all = await getManyCompanyEntitlements([...ids, "garbage", new mongoose.Types.ObjectId()]);
      expect(queries.length).toBe(small);
      expect(queries.length).toBeLessThanOrEqual(4);
      expect(all.size).toBe(ids.length);
      expect(all.get(String(ids[1]))?.planKey).toBe("pro");
      expect(all.get(String(ids[3]))?.planKey).toBe("business");
      expect(all.get(String(ids[2]))?.source).toBe("legacy");
    } finally {
      mongoose.set("debug", false);
    }
    expect((await getManyCompanyEntitlements([])).size).toBe(0);
  });

  it("T7 budgets: cached ≤ 5 ms in-process (median), uncached ≤ 50 ms (median)", async () => {
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const uncached: number[] = [];
    for (let index = 0; index < 9; index += 1) {
      await invalidateEntitlements(companyId);
      const start = performance.now();
      await fresh(companyId);
      uncached.push(performance.now() - start);
    }
    // "cached" = the M09 inputs come from the cache; the Company row is one _id read by design.
    const cached: number[] = [];
    for (let index = 0; index < 30; index += 1) {
      const start = performance.now();
      await fresh(companyId);
      cached.push(performance.now() - start);
    }
    expect(median(cached)).toBeLessThanOrEqual(5);
    expect(median(uncached)).toBeLessThanOrEqual(50);
  });
});
