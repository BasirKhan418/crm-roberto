/**
 * M09/B4 (T1): the licence state machine and the daily licence-cron rules (lib/modules/subscription-state.ts), every
 * branch: manual transitions (valid / invalid / no-op), trial end, past_due → grace one day after the period end,
 * grace → suspended at periodEnd + graceDays (same instant as the resolver's accessEndsAt), the fixpoint, cancelled
 * expiry once per end date, renewal reminder 7 days before (manual + active only, once per date).
 */
import { describe, expect, it } from "vitest";

import { licenceState } from "@/lib/modules/resolve-entitlements";
import {
  LICENCE_STATUSES,
  PAST_DUE_TO_GRACE_DAYS,
  RENEWAL_REMINDER_DAYS,
  SUBSCRIPTION_TRANSITIONS,
  allowedTransitions,
  canTransition,
  cancelledExpiryDue,
  checkTransition,
  isLicenceStatus,
  licenceCronSteps,
  nextLicenceStep,
  renewalReminderDue,
  type LicenceCronInput,
} from "@/lib/modules/subscription-state";
import type { LicenceStatus } from "@/lib/modules/resolve-entitlements";

const DAY = 86_400_000;
const T0 = new Date("2026-12-10T00:00:00.000Z");
const at = (days: number, hours = 0) => new Date(T0.getTime() + days * DAY + hours * 3_600_000);

describe("manual transitions (spec B4)", () => {
  const VALID: Array<[LicenceStatus, LicenceStatus]> = [
    ["trialing", "active"],
    ["trialing", "past_due"],
    ["trialing", "cancelled"],
    ["active", "past_due"],
    ["active", "cancelled"],
    ["active", "suspended"],
    ["past_due", "active"],
    ["past_due", "grace"],
    ["past_due", "suspended"],
    ["grace", "active"],
    ["grace", "suspended"],
    ["grace", "cancelled"],
    ["suspended", "active"],
    ["cancelled", "active"],
  ];

  it("allows exactly the 14 transitions of the spec and refuses every other move", () => {
    const valid = new Set(VALID.map(([from, to]) => `${from}>${to}`));
    for (const from of LICENCE_STATUSES) {
      for (const to of LICENCE_STATUSES) {
        const verdict = checkTransition(from, to);
        if (from === to) expect(verdict, `${from}>${to}`).toBe("noop");
        else expect(verdict, `${from}>${to}`).toBe(valid.has(`${from}>${to}`) ? "allowed" : "invalid");
        expect(canTransition(from, to)).toBe(verdict === "allowed");
      }
    }
    expect(Object.values(SUBSCRIPTION_TRANSITIONS).flat()).toHaveLength(14);
  });

  it("lists the allowed targets as a copy (callers cannot change the machine)", () => {
    const list = allowedTransitions("active");
    expect(list).toEqual(["past_due", "cancelled", "suspended"]);
    list.push("trialing");
    expect(allowedTransitions("active")).toEqual(["past_due", "cancelled", "suspended"]);
    expect(allowedTransitions("suspended")).toEqual(["active"]);
  });

  it("recognises licence statuses", () => {
    for (const status of LICENCE_STATUSES) expect(isLicenceStatus(status)).toBe(true);
    expect(isLicenceStatus("legacy")).toBe(false);
    expect(isLicenceStatus(3)).toBe(false);
    expect(isLicenceStatus(null)).toBe(false);
  });
});

describe("cron steps", () => {
  it("trialing: nothing before trialEndsAt or without it; past_due from the end instant", () => {
    expect(nextLicenceStep({ status: "trialing", trialEndsAt: T0 }, at(0, -1))).toBeNull();
    expect(nextLicenceStep({ status: "trialing", trialEndsAt: null }, at(100))).toBeNull();
    expect(nextLicenceStep({ status: "trialing" }, at(100))).toBeNull();
    expect(nextLicenceStep({ status: "trialing", trialEndsAt: T0 }, T0)).toEqual({ from: "trialing", to: "past_due", event: "trial_ended" });
  });

  it("past_due: grace one day after the period end (currentPeriodEnd, else trialEndsAt); nothing without an end", () => {
    const byPeriod: LicenceCronInput = { status: "past_due", currentPeriodEnd: T0, trialEndsAt: at(-30), graceDays: 14 };
    expect(nextLicenceStep(byPeriod, at(PAST_DUE_TO_GRACE_DAYS, -1))).toBeNull();
    expect(nextLicenceStep(byPeriod, at(PAST_DUE_TO_GRACE_DAYS))).toEqual({ from: "past_due", to: "grace", event: "period_ended" });
    const byTrial: LicenceCronInput = { status: "past_due", trialEndsAt: T0, graceDays: 14 };
    expect(nextLicenceStep(byTrial, at(1))).toEqual({ from: "past_due", to: "grace", event: "period_ended" });
    expect(nextLicenceStep({ status: "past_due", graceDays: 14 }, at(400))).toBeNull();
  });

  it("grace: suspended at periodEnd + graceDays (= the resolver's accessEndsAt), never before; no end → nothing", () => {
    const grace: LicenceCronInput = { status: "grace", currentPeriodEnd: T0, graceDays: 14 };
    expect(nextLicenceStep(grace, at(14, -1))).toBeNull();
    expect(nextLicenceStep(grace, at(14))).toEqual({ from: "grace", to: "suspended", event: "grace_ended" });
    expect(licenceState({ status: "grace", currentPeriodEnd: T0, graceDays: 14 }, at(14)).expired).toBe(true);
    expect(licenceState({ status: "grace", currentPeriodEnd: T0, graceDays: 14 }, at(14, -1)).expired).toBe(false);
    expect(nextLicenceStep({ status: "grace", graceDays: 14 }, at(400))).toBeNull();
  });

  it("graceDays missing, negative or not a number count as 0", () => {
    for (const graceDays of [undefined, null, -3, Number.NaN]) {
      expect(nextLicenceStep({ status: "grace", currentPeriodEnd: T0, graceDays }, T0)).toEqual({ from: "grace", to: "suspended", event: "grace_ended" });
    }
  });

  it("past_due beyond periodEnd + graceDays still passes through grace first", () => {
    expect(nextLicenceStep({ status: "past_due", currentPeriodEnd: T0, graceDays: 0 }, T0)).toEqual({ from: "past_due", to: "grace", event: "period_ended" });
  });

  it("active, suspended and cancelled never move automatically", () => {
    for (const status of ["active", "suspended", "cancelled"] as const) {
      expect(nextLicenceStep({ status, trialEndsAt: at(-50), currentPeriodEnd: at(-50), graceDays: 0 }, at(10))).toBeNull();
    }
  });

  it("licenceCronSteps runs to a fixpoint: the chain of the day in order, then nothing", () => {
    const trial: LicenceCronInput = { status: "trialing", trialEndsAt: T0, graceDays: 14 };
    expect(licenceCronSteps(trial, at(0, 6)).map((step) => step.to)).toEqual(["past_due"]);
    expect(licenceCronSteps({ ...trial, status: "past_due" }, at(0, 6))).toEqual([]);
    expect(licenceCronSteps({ ...trial, status: "past_due" }, at(1, 6)).map((step) => step.to)).toEqual(["grace"]);
    expect(licenceCronSteps({ ...trial, status: "grace" }, at(13, 6))).toEqual([]);
    expect(licenceCronSteps({ ...trial, status: "grace" }, at(14, 6)).map((step) => step.to)).toEqual(["suspended"]);
    // A cron that did not run for a month catches up in one run, every step in order.
    expect(licenceCronSteps(trial, at(40)).map((step) => `${step.from}>${step.to}:${step.event}`)).toEqual([
      "trialing>past_due:trial_ended",
      "past_due>grace:period_ended",
      "grace>suspended:grace_ended",
    ]);
    expect(licenceCronSteps({ status: "active" }, at(40))).toEqual([]);
  });
});

describe("cancelled expiry", () => {
  it("due once the end passed (cancelAt, else currentPeriodEnd), once per end date", () => {
    expect(cancelledExpiryDue({ status: "active", cancelAt: T0 }, at(1))).toBeNull();
    expect(cancelledExpiryDue({ status: "cancelled", cancelAt: T0 }, at(0, -1))).toBeNull();
    expect(cancelledExpiryDue({ status: "cancelled", cancelAt: T0 }, T0)).toEqual(T0);
    expect(cancelledExpiryDue({ status: "cancelled", cancelAt: null, currentPeriodEnd: T0 }, at(2))).toEqual(T0);
    expect(cancelledExpiryDue({ status: "cancelled" }, at(2))).toBeNull();
    expect(cancelledExpiryDue({ status: "cancelled", cancelAt: T0, cancelExpiredFor: new Date(T0) }, at(2))).toBeNull();
    expect(cancelledExpiryDue({ status: "cancelled", cancelAt: at(5), cancelExpiredFor: T0 }, at(6))).toEqual(at(5));
  });
});

describe("renewal reminder", () => {
  const renewal: LicenceCronInput = { status: "active", source: "manual", renewalDate: T0 };

  it("due from renewalDate − 7 days until the renewal, manual active licences only, once per date", () => {
    expect(renewalReminderDue(renewal, at(-RENEWAL_REMINDER_DAYS, -1))).toBeNull();
    expect(renewalReminderDue(renewal, at(-RENEWAL_REMINDER_DAYS))).toEqual(T0);
    expect(renewalReminderDue(renewal, at(0, -1))).toEqual(T0);
    expect(renewalReminderDue(renewal, T0)).toBeNull();
    expect(renewalReminderDue({ ...renewal, source: undefined }, at(-1))).toEqual(T0);
    expect(renewalReminderDue({ ...renewal, source: null }, at(-1))).toEqual(T0);
    expect(renewalReminderDue({ ...renewal, source: "stripe" }, at(-1))).toBeNull();
    expect(renewalReminderDue({ ...renewal, status: "trialing" }, at(-1))).toBeNull();
    expect(renewalReminderDue({ ...renewal, renewalDate: null }, at(-1))).toBeNull();
    expect(renewalReminderDue({ ...renewal, lastRenewalReminderFor: new Date(T0) }, at(-1))).toBeNull();
    expect(renewalReminderDue({ ...renewal, lastRenewalReminderFor: at(-365) }, at(-1))).toEqual(T0);
  });
});
