/**
 * M06/B7 core (M06-D9): CompanyUsage against a real Mongo. consumeQuota is atomic (concurrent uploads never pass
 * the limit together), 0 = off → 402 error with quota/used, storage carries forward to a new month while the
 * monthly metrics restart at 0, recordUsage decrements without going negative, companies never share counters.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanyUsage from "@/db/models/CompanyUsage";
import { consumeQuota, getCompanyQuotas, getUsage, QuotaExceededError, quotaExceededResponse, recordUsage } from "@/lib/usage/quotas";
import { makeCompany } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const DEC = new Date("2026-12-10T10:00:00.000Z");
const JAN = new Date("2027-01-05T10:00:00.000Z");
const GB = 1024 ** 3;
let alpha: string;
let beta: string;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  alpha = String((await makeCompany({ name: "Alpha" }))._id);
  beta = String((await makeCompany({ name: "Beta" }))._id);
});

const setQuotas = (companyId: string, quotas: Record<string, number>) => Company.updateOne({ _id: companyId }, { $set: Object.fromEntries(Object.entries(quotas).map(([key, value]) => [`quotas.${key}`, value])) });

describe("quotas", () => {
  it("a company without quotas gets the defaults", async () => {
    expect(await getCompanyQuotas(alpha)).toEqual({ storageGb: 10, voiceMinutesPerMonth: 0, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 });
  });

  it("consumes up to the exact limit, then refuses with quota and used", async () => {
    await setQuotas(alpha, { voiceMinutesPerMonth: 1 });
    await consumeQuota({ companyId: alpha, metric: "voiceSeconds", increment: 50, now: DEC });
    await consumeQuota({ companyId: alpha, metric: "voiceSeconds", increment: 10, now: DEC });
    const error = await consumeQuota({ companyId: alpha, metric: "voiceSeconds", increment: 1, now: DEC }).catch((caught) => caught);
    expect(error).toBeInstanceOf(QuotaExceededError);
    expect(error).toMatchObject({ metric: "voiceSeconds", quota: 60, used: 60 });
    const response = quotaExceededResponse(error);
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "voiceSeconds", quota: 60, used: 60 });
  });

  it("0 = the option is off, even for 1 second", async () => {
    await expect(consumeQuota({ companyId: alpha, metric: "transcriptionSeconds", increment: 1, now: DEC })).rejects.toBeInstanceOf(QuotaExceededError);
    expect((await getUsage(alpha, "2026-12")).transcriptionSeconds).toBe(0);
  });

  it("20 concurrent 1 GB uploads against 10 GB: exactly 10 pass and the counter equals 10 GB", async () => {
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => consumeQuota({ companyId: alpha, metric: "storageBytes", increment: GB, now: DEC })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(10);
    expect(results.filter((result) => result.status === "rejected").every((result) => (result as PromiseRejectedResult).reason instanceof QuotaExceededError)).toBe(true);
    expect((await getUsage(alpha, "2026-12")).storageBytes).toBe(10 * GB);
    expect(await CompanyUsage.countDocuments({ companyId: alpha, period: "2026-12" })).toBe(1);
  });

  it("carries storage forward to a new month; monthly metrics restart at 0", async () => {
    await setQuotas(alpha, { voiceMinutesPerMonth: 10 });
    await consumeQuota({ companyId: alpha, metric: "storageBytes", increment: 500, now: DEC });
    await consumeQuota({ companyId: alpha, metric: "voiceSeconds", increment: 120, now: DEC });
    expect(await getUsage(alpha, "2027-01")).toMatchObject({ storageBytes: 500, voiceSeconds: 0 });
    await consumeQuota({ companyId: alpha, metric: "storageBytes", increment: 100, now: JAN });
    expect(await getUsage(alpha, "2027-01")).toMatchObject({ storageBytes: 600, voiceSeconds: 0 });
    expect(await getUsage(alpha, "2026-12")).toMatchObject({ storageBytes: 500, voiceSeconds: 120 });
  });

  it("recordUsage decrements storage but never below 0", async () => {
    await consumeQuota({ companyId: alpha, metric: "storageBytes", increment: 300, now: DEC });
    expect((await recordUsage({ companyId: alpha, metric: "storageBytes", increment: -100, now: DEC })).storageBytes).toBe(200);
    expect((await recordUsage({ companyId: alpha, metric: "storageBytes", increment: -1000, now: DEC })).storageBytes).toBe(0);
    expect((await getUsage(alpha, "2026-12")).storageBytes).toBe(0);
  });

  it("companies never share counters", async () => {
    await consumeQuota({ companyId: alpha, metric: "storageBytes", increment: 1234, now: DEC });
    expect((await getUsage(beta, "2026-12")).storageBytes).toBe(0);
  });

  it("rejects a negative increment in consumeQuota", async () => {
    await expect(consumeQuota({ companyId: alpha, metric: "storageBytes", increment: -1, now: DEC })).rejects.toThrow();
  });
});
