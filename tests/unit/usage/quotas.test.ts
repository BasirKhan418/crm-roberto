/**
 * M06/B7 core (M06-D9): quota maths. 0 = option off; allowed while used + increment ≤ limit; defaults when the
 * company has no or invalid quotas; units (GB → bytes, minutes → seconds); Luxembourg month boundaries.
 */
import { describe, expect, it } from "vitest";

import { isWithinQuota, metricLimit, normalizeQuotas, usagePeriod } from "@/lib/usage/quotas";

describe("isWithinQuota", () => {
  it.each([
    [{ limit: 100, used: 0, increment: 100 }, true],
    [{ limit: 100, used: 40, increment: 60 }, true],
    [{ limit: 100, used: 40, increment: 61 }, false],
    [{ limit: 100, used: 100, increment: 1 }, false],
    [{ limit: 0, used: 0, increment: 1 }, false],
    [{ limit: 0, used: 0, increment: 0 }, true],
    [{ limit: 100, used: 150, increment: 0 }, true],
    [{ limit: 100, used: 150, increment: -10 }, true],
    [{ limit: -5, used: 0, increment: 1 }, false],
  ])("%j → %s", (params, expected) => {
    expect(isWithinQuota(params)).toBe(expected);
  });
});

describe("normalizeQuotas", () => {
  it("defaults: 10 GB storage, every paid option off", () => {
    expect(normalizeQuotas(null)).toEqual({ storageGb: 10, voiceMinutesPerMonth: 0, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 });
  });

  it("keeps valid values (0 included) and replaces negative / non-numeric ones by the default", () => {
    expect(normalizeQuotas({ storageGb: 0, voiceMinutesPerMonth: 120, videoGbPerMonth: -1, transcriptionMinutesPerMonth: "60" })).toEqual({
      storageGb: 0,
      voiceMinutesPerMonth: 120,
      videoGbPerMonth: 0,
      transcriptionMinutesPerMonth: 0,
    });
  });
});

describe("metricLimit", () => {
  const quotas = { storageGb: 1.5, voiceMinutesPerMonth: 10, videoGbPerMonth: 2, transcriptionMinutesPerMonth: 0.5 };
  it.each([
    ["storageBytes", Math.floor(1.5 * 1024 ** 3)],
    ["voiceSeconds", 600],
    ["videoBytes", 2 * 1024 ** 3],
    ["transcriptionSeconds", 30],
  ] as const)("%s → %i", (metric, limit) => {
    expect(metricLimit(quotas, metric)).toBe(limit);
  });
});

describe("usagePeriod", () => {
  it("uses the Luxembourg month: 31 Jan 23:30 UTC is already February", () => {
    expect(usagePeriod(new Date("2027-01-31T23:30:00.000Z"))).toBe("2027-02");
    expect(usagePeriod(new Date("2027-01-31T22:30:00.000Z"))).toBe("2027-01");
  });
});
