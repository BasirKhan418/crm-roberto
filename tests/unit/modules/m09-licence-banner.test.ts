/**
 * M09/F1: licence banner rules (lib/licence-banner.ts): trial ≤ 7 days, payment overdue / grace, cancelled in grace,
 * per-day dismissal, EN / FR messages, "Contact us" for administrators only.
 */
import { describe, expect, it } from "vitest";

import {
  TRIAL_BANNER_DAYS,
  canManageLicence,
  formatBannerDate,
  isDismissedToday,
  licenceBannerMessage,
  licenceBannerState,
  licenceBannerStorageKey,
  localDayKey,
} from "@/lib/licence-banner";
import type { LicenceSummary } from "@/lib/modules/resolve-entitlements";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const base: LicenceSummary = {
  status: "active",
  planKey: "pro",
  trialEndsAt: null,
  renewalDate: null,
  accessEndsAt: null,
  readOnlyWarning: false,
  cancelledInGrace: false,
};
const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString();

describe("licenceBannerState", () => {
  it("no licence, active, suspended, cancelled after grace → no banner", () => {
    expect(licenceBannerState(null, NOW)).toBeNull();
    expect(licenceBannerState(undefined, NOW)).toBeNull();
    expect(licenceBannerState(base, NOW)).toBeNull();
    expect(licenceBannerState({ ...base, status: "suspended" }, NOW)).toBeNull();
    expect(licenceBannerState({ ...base, status: "cancelled" }, NOW)).toBeNull();
  });

  it("trial: shown from 7 days left (rounded up), not before, not without a date", () => {
    expect(TRIAL_BANNER_DAYS).toBe(7);
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: inDays(8) }, NOW)).toBeNull();
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: inDays(7) }, NOW)).toEqual({ kind: "trial", days: 7, endsAt: inDays(7) });
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: inDays(0.25) }, NOW)).toMatchObject({ kind: "trial", days: 1 });
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: null }, NOW)).toBeNull();
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: "not a date" }, NOW)).toBeNull();
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: inDays(-1) }, NOW)).toBeNull();
  });

  it("payment overdue (readOnlyWarning) wins, with or without an end date", () => {
    expect(licenceBannerState({ ...base, status: "past_due", readOnlyWarning: true, accessEndsAt: inDays(5) }, NOW)).toEqual({ kind: "overdue", endsAt: inDays(5) });
    expect(licenceBannerState({ ...base, status: "grace", readOnlyWarning: true }, NOW)).toEqual({ kind: "overdue", endsAt: null });
    expect(licenceBannerState({ ...base, status: "trialing", trialEndsAt: inDays(-1), readOnlyWarning: true, accessEndsAt: inDays(6) }, NOW)).toMatchObject({ kind: "overdue" });
  });

  it("cancelled in grace", () => {
    expect(licenceBannerState({ ...base, status: "cancelled", cancelledInGrace: true, accessEndsAt: inDays(20) }, NOW)).toEqual({ kind: "cancelled", endsAt: inDays(20) });
  });
});

describe("messages (EN / FR)", () => {
  it("trial singular / plural", () => {
    expect(licenceBannerMessage({ kind: "trial", days: 1, endsAt: inDays(1) }, "en")).toBe("Your trial ends in 1 day.");
    expect(licenceBannerMessage({ kind: "trial", days: 3, endsAt: inDays(3) }, "en")).toBe("Your trial ends in 3 days.");
    expect(licenceBannerMessage({ kind: "trial", days: 3, endsAt: inDays(3) }, "fr")).toBe("Votre essai se termine dans 3 jours.");
  });

  it("overdue and cancelled, with and without a date", () => {
    const end = "2026-12-24T12:00:00.000Z";
    expect(licenceBannerMessage({ kind: "overdue", endsAt: end }, "en")).toBe(`Payment overdue: access ends on ${formatBannerDate(end, "en")}.`);
    expect(licenceBannerMessage({ kind: "overdue", endsAt: end }, "fr")).toContain("Paiement en retard");
    expect(licenceBannerMessage({ kind: "overdue", endsAt: null }, "en")).toMatch(/renew your licence/);
    expect(licenceBannerMessage({ kind: "cancelled", endsAt: end }, "fr")).toContain(formatBannerDate(end, "fr"));
    expect(licenceBannerMessage({ kind: "cancelled", endsAt: null }, "en")).toBe("Your licence was cancelled.");
    expect(formatBannerDate(end, "fr")).toMatch(/décembre 2026/);
    expect(formatBannerDate(end, "en")).toMatch(/December 2026/);
  });
});

describe("dismissal per day and roles", () => {
  it("dismissed only for the same local day, per company key", () => {
    const today = localDayKey(NOW);
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(isDismissedToday(today, NOW)).toBe(true);
    expect(isDismissedToday(localDayKey(new Date(NOW.getTime() - 86_400_000)), NOW)).toBe(false);
    expect(isDismissedToday(null, NOW)).toBe(false);
    expect(licenceBannerStorageKey("abc")).toBe("licence-banner-dismissed:abc");
    expect(licenceBannerStorageKey(null)).toBe("licence-banner-dismissed:none");
  });

  it("Contact us for administrators (and the Super Admin) only", () => {
    expect(canManageLicence("administrator")).toBe(true);
    expect(canManageLicence("super_admin")).toBe(true);
    for (const role of ["manager", "standard_user", "technician", "read_only", "secretary", null, undefined]) expect(canManageLicence(role)).toBe(false);
  });
});
