/**
 * M09/B4: the licence status state machine and the daily licence-cron rules, as PURE functions (no DB, no clock: pass
 * `now`; 100 % branches, tests/unit/modules/subscription-state.test.ts).
 *
 * Manual transitions (Super Admin, M09 spec B4):
 *   trialing  → active | past_due | cancelled
 *   active    → past_due | cancelled | suspended
 *   past_due  → active | grace | suspended
 *   grace     → active | suspended | cancelled
 *   suspended → active
 *   cancelled → active (reactivate)
 * The same status is not a transition (a no-op, never an error).
 *
 * Daily licence cron (lib/cron/licence-pass.ts), applied to a fixpoint so one run reaches the state of the day and a
 * second run the same day finds nothing to do:
 *   trialing, now ≥ trialEndsAt                               → past_due   ("trial_ended")
 *   past_due, now ≥ periodEnd + 1 day                          → grace      ("period_ended")
 *     periodEnd = currentPeriodEnd ?? trialEndsAt; the one day keeps "payment overdue" visible for a full day before
 *     the grace notice (a trial that ends today is past_due today, in grace tomorrow);
 *   grace (or past_due), now ≥ periodEnd + graceDays          → suspended  ("grace_ended")
 *     = the moment lib/modules/resolve-entitlements.ts stops the modules (accessEndsAt), so the status and the
 *     entitlements agree;
 *   cancelled, now ≥ (cancelAt ?? currentPeriodEnd), not yet recorded for that date → "licence expired" event (the
 *     resolver already keeps only the core modules; the cron records it once and tells the administrators);
 *   active + manual, renewalDate − 7 days ≤ now < renewalDate, no reminder yet for that renewalDate → reminder once.
 * Without the date a rule needs (no trialEndsAt / no period end) nothing happens automatically.
 */
import type { LicenceStatus } from "@/lib/modules/resolve-entitlements";

export const LICENCE_STATUSES: readonly LicenceStatus[] = ["trialing", "active", "past_due", "grace", "cancelled", "suspended"];

export const SUBSCRIPTION_TRANSITIONS: Readonly<Record<LicenceStatus, readonly LicenceStatus[]>> = {
  trialing: ["active", "past_due", "cancelled"],
  active: ["past_due", "cancelled", "suspended"],
  past_due: ["active", "grace", "suspended"],
  grace: ["active", "suspended", "cancelled"],
  suspended: ["active"],
  cancelled: ["active"],
};

const DAY_MS = 86_400_000;
export const RENEWAL_REMINDER_DAYS = 7;
/** past_due stays visible for one full day after the period end before the subscription moves to grace. */
export const PAST_DUE_TO_GRACE_DAYS = 1;

export function isLicenceStatus(value: unknown): value is LicenceStatus {
  return typeof value === "string" && (LICENCE_STATUSES as readonly string[]).includes(value);
}

/** Statuses a subscription may move to from `from` (the UI enables only these). */
export function allowedTransitions(from: LicenceStatus): LicenceStatus[] {
  return [...SUBSCRIPTION_TRANSITIONS[from]];
}

/** "noop" = same status; "allowed" = a valid transition; "invalid" = refused (409). */
export function checkTransition(from: LicenceStatus, to: LicenceStatus): "noop" | "allowed" | "invalid" {
  if (from === to) return "noop";
  return SUBSCRIPTION_TRANSITIONS[from].includes(to) ? "allowed" : "invalid";
}

export function canTransition(from: LicenceStatus, to: LicenceStatus): boolean {
  return checkTransition(from, to) === "allowed";
}

/** The licence fields the cron rules read. */
export type LicenceCronInput = {
  status: LicenceStatus;
  source?: "manual" | "stripe" | null;
  trialEndsAt?: Date | null;
  currentPeriodEnd?: Date | null;
  renewalDate?: Date | null;
  graceDays?: number | null;
  cancelAt?: Date | null;
  cancelExpiredFor?: Date | null;
  lastRenewalReminderFor?: Date | null;
};

export type LicenceCronEvent = "trial_ended" | "period_ended" | "grace_ended";
export type LicenceCronStep = { from: LicenceStatus; to: LicenceStatus; event: LicenceCronEvent };

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function graceDaysOf(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** One automatic status step at `now`, or null when the status is final for today. */
export function nextLicenceStep(input: LicenceCronInput, now: Date): LicenceCronStep | null {
  const periodEnd = input.currentPeriodEnd ?? input.trialEndsAt ?? null;
  const at = now.getTime();
  switch (input.status) {
    case "trialing":
      return input.trialEndsAt && at >= input.trialEndsAt.getTime() ? { from: "trialing", to: "past_due", event: "trial_ended" } : null;
    case "past_due":
    case "grace": {
      if (!periodEnd) return null;
      if (at >= addDays(periodEnd, graceDaysOf(input.graceDays)).getTime()) {
        // past_due always passes through grace (history and notices stay in order).
        return input.status === "past_due" ? { from: "past_due", to: "grace", event: "period_ended" } : { from: "grace", to: "suspended", event: "grace_ended" };
      }
      if (input.status === "past_due" && at >= addDays(periodEnd, PAST_DUE_TO_GRACE_DAYS).getTime()) return { from: "past_due", to: "grace", event: "period_ended" };
      return null;
    }
    default:
      return null;
  }
}

/** Every automatic step at `now`, in order (fixpoint of nextLicenceStep; at most three steps). */
export function licenceCronSteps(input: LicenceCronInput, now: Date): LicenceCronStep[] {
  const steps: LicenceCronStep[] = [];
  let current: LicenceCronInput = input;
  for (let step = nextLicenceStep(current, now); step; step = nextLicenceStep(current, now)) {
    steps.push(step);
    current = { ...current, status: step.to };
  }
  return steps;
}

/** The end of a cancelled licence that the cron has not recorded yet (null = nothing to record). */
export function cancelledExpiryDue(input: LicenceCronInput, now: Date): Date | null {
  if (input.status !== "cancelled") return null;
  const end = input.cancelAt ?? input.currentPeriodEnd ?? null;
  if (!end || now.getTime() < end.getTime()) return null;
  if (input.cancelExpiredFor && input.cancelExpiredFor.getTime() === end.getTime()) return null;
  return end;
}

/** The renewal date to remind about (7 days before, manual active licences, once per date), else null. */
export function renewalReminderDue(input: LicenceCronInput, now: Date): Date | null {
  if (input.status !== "active" || (input.source ?? "manual") !== "manual" || !input.renewalDate) return null;
  const renewal = input.renewalDate.getTime();
  const at = now.getTime();
  if (at >= renewal || at < addDays(input.renewalDate, -RENEWAL_REMINDER_DAYS).getTime()) return null;
  if (input.lastRenewalReminderFor && input.lastRenewalReminderFor.getTime() === renewal) return null;
  return input.renewalDate;
}
