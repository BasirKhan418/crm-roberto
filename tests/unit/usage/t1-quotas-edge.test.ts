/**
 * M06/T1: pure parts of lib/usage/quotas.ts beyond quotas.test.ts (lead): QuotaExceededError and the 402 body of
 * quotaExceededResponse (M06 §4.3: metric, quota, used; i18n message; no stack), invalid quota values (NaN,
 * Infinity, strings, null) fall back to the defaults, fractional quotas floor to whole bytes / seconds, the exact
 * boundary of isWithinQuota (used + increment = limit passes, +1 refuses), and the Luxembourg month boundaries
 * (new year, both DST switches). The database parts (consume / record / carry-forward) are covered by
 * tests/integration/usage/*.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_COMPANY_QUOTAS } from "@/lib/media/constants";
import { isWithinQuota, metricLimit, normalizeQuotas, QuotaExceededError, quotaExceededResponse, USAGE_METRICS, usagePeriod } from "@/lib/usage/quotas";

const GB = 1024 ** 3;

describe("QuotaExceededError + quotaExceededResponse", () => {
  it("carries metric, quota and used; is an Error with its own name", () => {
    const error = new QuotaExceededError({ metric: "voiceSeconds", quota: 600, used: 590 });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("QuotaExceededError");
    expect(error.message).toBe("Quota exceeded: voiceSeconds");
    expect([error.metric, error.quota, error.used]).toEqual(["voiceSeconds", 600, 590]);
  });

  it.each(USAGE_METRICS)("402 body for %s: success false, i18n message, metric / quota / used only", async (metric) => {
    const response = quotaExceededResponse(new QuotaExceededError({ metric, quota: 10 * GB, used: 10 * GB - 1 }));
    expect(response.status).toBe(402);
    const body = await response.json();
    expect(body).toEqual({ success: false, message: "__i18n__:usage.quotaExceeded", metric, quota: 10 * GB, used: 10 * GB - 1 });
    expect(JSON.stringify(body)).not.toMatch(/stack|Error/);
  });
});

describe("normalizeQuotas: invalid values fall back to the defaults", () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, "5", null, undefined, true, {}])("%s", (value) => {
    expect(normalizeQuotas({ storageGb: value, voiceMinutesPerMonth: value, videoGbPerMonth: value, transcriptionMinutesPerMonth: value })).toEqual(DEFAULT_COMPANY_QUOTAS);
  });

  it("keeps fractional and very large valid values", () => {
    expect(normalizeQuotas({ storageGb: 0.5, voiceMinutesPerMonth: 0.25, videoGbPerMonth: 1e6, transcriptionMinutesPerMonth: 0 })).toEqual({
      storageGb: 0.5,
      voiceMinutesPerMonth: 0.25,
      videoGbPerMonth: 1e6,
      transcriptionMinutesPerMonth: 0,
    });
    expect(normalizeQuotas(undefined)).toEqual(DEFAULT_COMPANY_QUOTAS);
  });
});

describe("metricLimit floors to whole units", () => {
  it.each([
    [{ storageGb: 0.000001, voiceMinutesPerMonth: 0.01, videoGbPerMonth: 1 / 3, transcriptionMinutesPerMonth: 1 / 7 }, { storageBytes: 1073, voiceSeconds: 0, videoBytes: 357913941, transcriptionSeconds: 8 }],
    [{ storageGb: 0, voiceMinutesPerMonth: 0, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 }, { storageBytes: 0, voiceSeconds: 0, videoBytes: 0, transcriptionSeconds: 0 }],
    [{ storageGb: 1000, voiceMinutesPerMonth: 600, videoGbPerMonth: 50, transcriptionMinutesPerMonth: 120 }, { storageBytes: 1000 * GB, voiceSeconds: 36000, videoBytes: 50 * GB, transcriptionSeconds: 7200 }],
  ])("%j", (quotas, limits) => {
    for (const metric of USAGE_METRICS) expect(metricLimit(quotas, metric), metric).toBe(limits[metric]);
  });
});

describe("isWithinQuota boundaries", () => {
  it("used + increment = limit passes; one more unit refuses; large byte counts stay exact", () => {
    const limit = 10 * GB;
    expect(isWithinQuota({ limit, used: limit - 4096, increment: 4096 })).toBe(true);
    expect(isWithinQuota({ limit, used: limit - 4096, increment: 4097 })).toBe(false);
    expect(isWithinQuota({ limit: 1000 * GB, used: 1000 * GB - 1, increment: 1 })).toBe(true);
    expect(isWithinQuota({ limit: 1000 * GB, used: 1000 * GB, increment: 1 })).toBe(false);
  });

  it("an option switched off (limit 0) refuses every positive increment but allows a 0 / negative correction", () => {
    for (const increment of [1, 0.5, GB]) expect(isWithinQuota({ limit: 0, used: 0, increment })).toBe(false);
    expect(isWithinQuota({ limit: 0, used: 5, increment: -5 })).toBe(true);
  });
});

describe("usagePeriod: Luxembourg months", () => {
  it.each([
    ["2026-12-31T22:59:59.999Z", "2026-12"],
    ["2026-12-31T23:00:00.000Z", "2027-01"],
    ["2027-03-31T21:59:59.999Z", "2027-03"], // CEST (UTC+2) already
    ["2027-03-31T22:00:00.000Z", "2027-04"],
    ["2027-10-31T22:59:59.999Z", "2027-10"], // CET again (UTC+1)
    ["2027-10-31T23:00:00.000Z", "2027-11"],
    ["2028-02-29T12:00:00.000Z", "2028-02"],
  ])("%s → %s", (instant, period) => {
    expect(usagePeriod(new Date(instant))).toBe(period);
  });

  it("defaults to now and is always YYYY-MM", () => {
    expect(usagePeriod()).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
  });
});
