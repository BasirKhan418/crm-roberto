/**
 * Universal trial settings and lifecycle (lib/trial/config.ts, pure): normalisation of stored settings, partial
 * updates, quotas, days left, reminders, phases, TEST numbering and trial-period documents.
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_PLATFORM_SETTINGS,
  DEFAULT_TRIAL_QUOTAS,
  dueTrialReminder,
  isTestInvoiceNumber,
  isTrialPeriodDocument,
  isWithinTrialQuota,
  mergePlatformSettings,
  normalizePlatformSettings,
  normalizeReminderDays,
  platformSettingsUpdateSchema,
  trialDaysLeft,
  trialPhase,
} from "@/lib/trial/config";

const DAY = 86_400_000;
const now = new Date("2026-12-06T10:00:00Z");

describe("normalizePlatformSettings", () => {
  it("fills every missing value with the defaults", () => {
    const view = normalizePlatformSettings(null);
    expect(view.registration).toEqual(DEFAULT_PLATFORM_SETTINGS.registration);
    expect(view.trial).toEqual(DEFAULT_PLATFORM_SETTINGS.trial);
  });

  it("keeps null quotas (unlimited), drops invalid values and unknown modes", () => {
    const view = normalizePlatformSettings({
      registration: { mode: "nope", notificationEmails: ["a@b.lu", "broken", 3] },
      trial: { durationDays: 30, quotas: { customers: null, quotes: -4, invoices: 7.9 }, reminderDaysBefore: [1, 7, 7, 99, "3"] },
    });
    expect(view.registration.mode).toBe("automatic");
    expect(view.registration.notificationEmails).toEqual(["a@b.lu"]);
    expect(view.trial.durationDays).toBe(30);
    expect(view.trial.quotas.customers).toBeNull();
    expect(view.trial.quotas.quotes).toBe(DEFAULT_TRIAL_QUOTAS.quotes);
    expect(view.trial.quotas.invoices).toBe(7);
    expect(view.trial.reminderDaysBefore).toEqual([7, 1]);
  });
});

describe("platformSettingsUpdateSchema + mergePlatformSettings", () => {
  it("rejects unknown keys and out-of-range values", () => {
    expect(platformSettingsUpdateSchema.safeParse({ other: true }).success).toBe(false);
    expect(platformSettingsUpdateSchema.safeParse({ trial: { durationDays: 0 } }).success).toBe(false);
    expect(platformSettingsUpdateSchema.safeParse({ registration: { mode: "open" } }).success).toBe(false);
    expect(platformSettingsUpdateSchema.safeParse({ trial: { quotas: { invoices: -1 } } }).success).toBe(false);
  });

  it("changes only the given fields; quotas merge per metric; modules and reminders are deduplicated", () => {
    const parsed = platformSettingsUpdateSchema.parse({
      registration: { mode: "approval" },
      trial: { quotas: { invoices: null }, moduleKeys: ["expenses", "expenses", "tickets"], reminderDaysBefore: [1, 5, 5] },
    });
    const merged = mergePlatformSettings(DEFAULT_PLATFORM_SETTINGS, parsed);
    expect(merged.registration.mode).toBe("approval");
    expect(merged.registration.notifySuperAdmins).toBe(true);
    expect(merged.trial.quotas.invoices).toBeNull();
    expect(merged.trial.quotas.customers).toBe(DEFAULT_TRIAL_QUOTAS.customers);
    expect(merged.trial.moduleKeys).toEqual(["expenses", "tickets"]);
    expect(merged.trial.reminderDaysBefore).toEqual([5, 1]);
    expect(merged.trial.durationDays).toBe(DEFAULT_PLATFORM_SETTINGS.trial.durationDays);
  });
});

describe("quotas, days left and reminders", () => {
  it("a null limit is unlimited; the limit itself is already out of quota", () => {
    expect(isWithinTrialQuota(1_000, null)).toBe(true);
    expect(isWithinTrialQuota(4, 5)).toBe(true);
    expect(isWithinTrialQuota(5, 5)).toBe(false);
  });

  it("counts whole days left, rounded up, never negative", () => {
    expect(trialDaysLeft(new Date(now.getTime() + 2.2 * DAY), now)).toBe(3);
    expect(trialDaysLeft(new Date(now.getTime() - DAY), now)).toBe(0);
    expect(trialDaysLeft(null, now)).toBe(0);
  });

  it("sends the closest due reminder once, nothing after the end", () => {
    const endsAt = new Date(now.getTime() + 2.5 * DAY); // 3 days left
    expect(dueTrialReminder({ endsAt, now, reminderDaysBefore: [7, 3, 1], remindersSent: [] })).toBe(3);
    expect(dueTrialReminder({ endsAt, now, reminderDaysBefore: [7, 3, 1], remindersSent: [3] })).toBe(7);
    expect(dueTrialReminder({ endsAt, now, reminderDaysBefore: [7, 3, 1], remindersSent: [7, 3] })).toBeNull();
    expect(dueTrialReminder({ endsAt: new Date(now.getTime() - DAY), now, reminderDaysBefore: [7, 3, 1], remindersSent: [] })).toBeNull();
    expect(normalizeReminderDays([0, 61, 2.5, 14, 14])).toEqual([14]);
  });
});

describe("trialPhase", () => {
  it("derives the phase from the status and the end date", () => {
    expect(trialPhase(null, now)).toBe("none");
    expect(trialPhase({ status: null }, now)).toBe("none");
    expect(trialPhase({ status: "active", endsAt: new Date(now.getTime() + DAY) }, now)).toBe("active");
    expect(trialPhase({ status: "active", endsAt: new Date(now.getTime() - 1) }, now)).toBe("expired");
    expect(trialPhase({ status: "expired" }, now)).toBe("expired");
    expect(trialPhase({ status: "converted", endsAt: new Date(now.getTime() - DAY) }, now)).toBe("converted");
  });
});

describe("TEST documents", () => {
  it("recognises the TEST numbering series", () => {
    expect(isTestInvoiceNumber("TEST-2026-001")).toBe(true);
    expect(isTestInvoiceNumber("test-av-2026-002")).toBe(true);
    expect(isTestInvoiceNumber("2026-001")).toBe(false);
    expect(isTestInvoiceNumber(null)).toBe(false);
  });

  it("a document is a trial document from the trial start until the conversion", () => {
    const startedAt = new Date("2026-11-01T00:00:00Z");
    const convertedAt = new Date("2026-11-20T00:00:00Z");
    expect(isTrialPeriodDocument(null, now)).toBe(false);
    expect(isTrialPeriodDocument({ startedAt }, new Date("2026-10-01T00:00:00Z"))).toBe(false);
    expect(isTrialPeriodDocument({ startedAt }, now)).toBe(true);
    expect(isTrialPeriodDocument({ startedAt, convertedAt }, new Date("2026-11-10T00:00:00Z"))).toBe(true);
    expect(isTrialPeriodDocument({ startedAt, convertedAt }, now)).toBe(false);
  });
});
