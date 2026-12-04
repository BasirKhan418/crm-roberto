/**
 * M09 §7 T2 gap audit (Wave 3, agent C): integration cases the existing T2 files leave open.
 *  1. Cached entitlements apply the date rules at CALL time (M09 §4.5 / entitlements.ts header): a cached trialing
 *     licence becomes read-only after trialEndsAt, a grace licence core-only after its grace days, a cancelled one keeps its
 *     modules until cancelAt then drops to core — without any invalidation or reload (load counters unchanged, inside
 *     the 300 s cache TTL).
 *  2. The licence cron invalidates what it changes: with the entitlements WARMED before the run, the status the
 *     company sees right after the run is the new one (past_due / grace), not the cached one.
 *  3. Two licence passes at the same instant (two instances, no Redis lock in tests) move each licence once, write
 *     one history entry and send one email per step (atomic claims).
 * Date frozen with vi.useFakeTimers({ toFake: ["Date"] }) (M08-D23 setup keeps the in-memory Mongo healthy).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { runLicencePass } from "@/lib/cron/licence-pass";
import { entitlementLoadCounts, getCompanyEntitlements, invalidateEntitlements } from "@/lib/modules/entitlements";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const T0 = new Date("2026-12-10T05:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const REDIS_KEYS = ["REDIS_HOST", "REDIS_PASSWORD"] as const;
const savedEnv: Partial<Record<(typeof REDIS_KEYS)[number], string | undefined>> = {};

type World = { companyId: string; adminEmail: string };

async function world(subscription: Record<string, unknown>): Promise<World> {
  const owner = new mongoose.Types.ObjectId();
  const company = await makeCompany({ ownerUserId: owner, name: "T2 Gap SARL" });
  const admin = await makeUser({ _id: owner, companyId: company._id, role: "administrator", locale: "en" });
  await CompanySubscription.create({ companyId: company._id, planKey: "business", graceDays: 14, ...subscription });
  return { companyId: String(company._id), adminEmail: String(admin.email) };
}

const mailsTo = (email: string) => getOutbox().filter((message) => message.to.includes(email));

beforeAll(async () => {
  // The in-process cache store (the Redis variant is covered by entitlements-cache.test.ts).
  for (const key of REDIS_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
  for (const key of REDIS_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

beforeEach(async () => {
  vi.setSystemTime(T0);
  await clearDb();
  await Promise.all([CompanySubscription.init(), Company.init()]);
  await seedModulesAndPlans();
  await invalidateEntitlements();
  clearOutbox();
});

describe("T2 gap: cached entitlements are never stale on dates", () => {
  // The cache TTL is 300 s (ENTITLEMENTS_CACHE_TTL_SECONDS): the "from the cache" phases stay inside it.
  it("trialing: on until trialEndsAt, then read-only — from the cache; core only after the grace days", async () => {
    const W = await world({ status: "trialing", trialEndsAt: at(MINUTE) });
    const warm = await getCompanyEntitlements(W.companyId);
    expect(warm).toMatchObject({ status: "trialing", readOnlyWarning: false, expired: false });
    expect(warm?.featureFlags.construction).toBe(true);
    const loads = entitlementLoadCounts();

    vi.setSystemTime(at(MINUTE - 1));
    expect(await getCompanyEntitlements(W.companyId)).toMatchObject({ readOnlyWarning: false, expired: false });
    vi.setSystemTime(at(MINUTE));
    const lapsed = await getCompanyEntitlements(W.companyId);
    expect(lapsed).toMatchObject({ readOnlyWarning: true, expired: false });
    expect(lapsed?.featureFlags.construction).toBe(true);
    // Both answers came from the cached inputs: the date rules ran at call time.
    expect(entitlementLoadCounts()).toEqual(loads);

    vi.setSystemTime(at(MINUTE + 14 * DAY));
    const expired = await getCompanyEntitlements(W.companyId);
    expect(expired).toMatchObject({ expired: true, readOnlyWarning: false });
    expect(expired?.featureFlags.construction).toBe(false);
    expect(expired?.modules.clients?.entitled).toBe(true);
  });

  it("grace: read-only until periodEnd + graceDays, then core only — from the cache", async () => {
    const W = await world({ status: "grace", currentPeriodEnd: at(-14 * DAY + 2 * MINUTE) });
    expect(await getCompanyEntitlements(W.companyId)).toMatchObject({ readOnlyWarning: true, expired: false });
    const loads = entitlementLoadCounts();
    vi.setSystemTime(at(2 * MINUTE));
    const ended = await getCompanyEntitlements(W.companyId);
    expect(ended).toMatchObject({ readOnlyWarning: false, expired: true });
    expect(ended?.featureFlags.construction).toBe(false);
    expect(entitlementLoadCounts()).toEqual(loads);
  });

  it("cancelled: modules kept until cancelAt (cancelledInGrace), core only from then on — from the cache", async () => {
    const W = await world({ status: "cancelled", cancelAt: at(3 * MINUTE), cancelledAt: T0, cancellationReason: "test" });
    expect(await getCompanyEntitlements(W.companyId)).toMatchObject({ cancelledInGrace: true, expired: false });
    const loads = entitlementLoadCounts();
    vi.setSystemTime(at(3 * MINUTE - 1));
    expect((await getCompanyEntitlements(W.companyId))?.featureFlags.construction).toBe(true);
    vi.setSystemTime(at(3 * MINUTE));
    const ended = await getCompanyEntitlements(W.companyId);
    expect(ended).toMatchObject({ cancelledInGrace: false, expired: true });
    expect(ended?.featureFlags.construction).toBe(false);
    expect(entitlementLoadCounts()).toEqual(loads);
  });
});

describe("T2 gap: the licence cron invalidates the entitlements it changes", () => {
  it("entitlements warmed before the run report the new status right after it (past_due, then grace)", async () => {
    const W = await world({ status: "trialing", trialEndsAt: T0 });
    vi.setSystemTime(at(-HOUR));
    expect((await getCompanyEntitlements(W.companyId))?.status).toBe("trialing");

    vi.setSystemTime(at(HOUR));
    expect((await getCompanyEntitlements(W.companyId))?.status).toBe("trialing"); // cached (date-lapsed, status unchanged)
    await runLicencePass({ now: at(HOUR) });
    expect(await getCompanyEntitlements(W.companyId)).toMatchObject({ status: "past_due", readOnlyWarning: true });

    vi.setSystemTime(at(DAY + HOUR));
    await runLicencePass({ now: at(DAY + HOUR) });
    expect((await getCompanyEntitlements(W.companyId))?.status).toBe("grace");
  });
});

describe("T2 gap: concurrent licence passes", () => {
  it("two passes at the same instant move each licence once, with one history entry and one email per step", async () => {
    const A = await world({ status: "trialing", trialEndsAt: T0 });
    const B = await world({ status: "grace", currentPeriodEnd: at(-20 * DAY) });
    const now = at(HOUR);
    vi.setSystemTime(now);

    const [first, second] = await Promise.all([runLicencePass({ now }), runLicencePass({ now })]);
    const moved = (key: "pastDue" | "suspended") => first.totals[key] + second.totals[key];
    expect(moved("pastDue")).toBe(1);
    expect(moved("suspended")).toBe(1);

    const a = await CompanySubscription.findOne({ companyId: A.companyId }).lean<{ status: string; history: Array<{ action: string }> }>();
    const b = await CompanySubscription.findOne({ companyId: B.companyId }).lean<{ status: string; history: Array<{ action: string }> }>();
    expect(a?.status).toBe("past_due");
    expect(a?.history.map((entry) => entry.action)).toEqual(["cron:trial_ended"]);
    expect(b?.status).toBe("suspended");
    expect(b?.history.map((entry) => entry.action)).toEqual(["cron:grace_ended"]);
    expect(mailsTo(A.adminEmail)).toHaveLength(1);
    expect(mailsTo(B.adminEmail)).toHaveLength(1);
    expect(await Company.findOne({ _id: B.companyId }).select("status").lean()).toMatchObject({ status: "suspended" });

    // A third pass the same instant changes nothing.
    const third = await runLicencePass({ now });
    expect(third.totals).toMatchObject({ pastDue: 0, grace: 0, suspended: 0, emailed: 0 });
  });
});
