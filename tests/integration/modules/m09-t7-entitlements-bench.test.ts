/**
 * M09/T7 micro-benchmark of getCompanyEntitlements (M09 §7 T7): cached ≤ 5 ms in-process, uncached ≤ 50 ms, and
 * ≤ 20 ms from Redis when a Redis is configured (REDIS_HOST + REDIS_PASSWORD, utils/otp/connectRedis.ts); without
 * one that case is skipped with the reason in its title.
 *
 * Budgets are checked on the p95 of many calls (after a warm-up), on a realistic licence: plan business, an add-on,
 * overrides and a hidden module, among 200 other subscribed companies. "Cached" = the M09 inputs (subscription,
 * plan, module definitions) come from the cache; the Company row is one _id read by design (M09-D15). Each uncached
 * sample follows invalidateEntitlements(companyId) and is proven to reload (entitlementLoadCounts).
 * (tests/integration/modules/entitlements-cache.test.ts checks the medians; this file checks the p95 of the spec.)
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { entitlementLoadCounts, getCompanyEntitlements, invalidateEntitlements } from "@/lib/modules/entitlements";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const REDIS_KEYS = ["REDIS_HOST", "REDIS_PORT", "REDIS_PASSWORD", "REDIS_USER"] as const;
const savedEnv: Partial<Record<(typeof REDIS_KEYS)[number], string | undefined>> = {};
const redisConfigured = Boolean(process.env.REDIS_HOST && process.env.REDIS_PASSWORD);

const WARM_UP = 20;
const CACHED_SAMPLES = 300;
const UNCACHED_SAMPLES = 60;
const OTHER_COMPANIES = 200;

let companyId: mongoose.Types.ObjectId;

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const value = sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
  // The measured number goes in the test output (perf reports quote it).
  console.log(`[m09-t7 bench] ${expect.getState().currentTestName}: p95 ${value.toFixed(2)} ms over ${samples.length} calls`);
  return value;
}

async function timed(): Promise<number> {
  const start = performance.now();
  const entitlements = await getCompanyEntitlements(companyId);
  const elapsed = performance.now() - start;
  expect(entitlements?.planKey).toBe("business");
  return elapsed;
}

async function cachedSamples(): Promise<number[]> {
  for (let index = 0; index < WARM_UP; index += 1) await timed();
  const loads = entitlementLoadCounts();
  const samples: number[] = [];
  for (let index = 0; index < CACHED_SAMPLES; index += 1) samples.push(await timed());
  // Every sample was served from the cache: no subscription / definitions reload.
  expect(entitlementLoadCounts()).toEqual(loads);
  return samples;
}

async function uncachedSamples(): Promise<number[]> {
  for (let index = 0; index < 5; index += 1) {
    await invalidateEntitlements(companyId);
    await timed();
  }
  const samples: number[] = [];
  for (let index = 0; index < UNCACHED_SAMPLES; index += 1) {
    await invalidateEntitlements(companyId);
    const before = entitlementLoadCounts().parts;
    samples.push(await timed());
    expect(entitlementLoadCounts().parts).toBe(before + 1);
  }
  return samples;
}

function useInProcessStore() {
  for (const key of REDIS_KEYS) delete process.env[key];
}

beforeAll(async () => {
  for (const key of REDIS_KEYS) savedEnv[key] = process.env[key];
  await startMongo();
  await clearDb();
  await seedModulesAndPlans();
  const company = await makeCompany({ name: "Bench Co" });
  companyId = company._id;
  await CompanySubscription.create({
    companyId,
    planKey: "business",
    status: "active",
    billingCycle: "monthly",
    addons: [{ moduleKey: "voiceMessages", quantity: 1 }],
    overrides: [{ moduleKey: "advancedRoles", enabled: true, reason: "bench" }],
    hiddenModuleKeys: ["tickets"],
    extraUsers: 2,
    currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
    renewalDate: new Date(Date.now() + 20 * 86_400_000),
  });
  const others = Array.from({ length: OTHER_COMPANIES }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    name: `Bench other ${index}`,
    slug: `bench-other-${index}-${Date.now()}`,
    status: "active",
    ownerUserId: new mongoose.Types.ObjectId(),
  }));
  await Company.insertMany(others);
  await CompanySubscription.insertMany(
    others.map((other, index) => ({ companyId: other._id, planKey: (["starter", "pro", "business"] as const)[index % 3], status: "active" }))
  );
  await invalidateEntitlements();
});

afterEach(() => {
  for (const key of REDIS_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

afterAll(async () => {
  await stopMongo();
});

describe("M09/T7 getCompanyEntitlements micro-benchmark", () => {
  it("in-process cache: p95 ≤ 5 ms", async () => {
    useInProcessStore();
    const samples = await cachedSamples();
    expect(p95(samples)).toBeLessThanOrEqual(5);
  });

  it("uncached (after invalidateEntitlements): p95 ≤ 50 ms", async () => {
    useInProcessStore();
    const samples = await uncachedSamples();
    expect(p95(samples)).toBeLessThanOrEqual(50);
  });

  it.skipIf(!redisConfigured)(
    `Redis cache: p95 ≤ 20 ms${redisConfigured ? "" : " (skipped: no Redis configured, REDIS_HOST / REDIS_PASSWORD unset)"}`,
    async () => {
      await invalidateEntitlements(companyId);
      const samples = await cachedSamples();
      expect(p95(samples)).toBeLessThanOrEqual(20);
    }
  );
});
