/**
 * M09/B4: daily licence pass (M09-D10: /api/cron/licences + scheduler job "licences", and every /api/cron/reminders
 * run — the daily Vercel cron; no vercel.json entry of its own).
 *
 * Rules (pure, lib/modules/subscription-state.ts): trial ended → past_due; past_due one day beyond the period end →
 * grace; grace (or past_due) beyond periodEnd + graceDays → suspended (Company.status synced through
 * syncCompanyStatusForLicence → updateCompanyStatus); cancelled beyond cancelAt (or the period end) → recorded once
 * (the entitlement resolver already keeps only the core modules); manual active licences get a renewal reminder once,
 * 7 days before renewalDate.
 *
 * Idempotent and safe with several instances: Redis-optional lock (lib/cron/optional-lock.ts) + one atomic claim per
 * step ({ status: from } → to; markers cancelExpiredFor / lastRenewalReminderFor), so a second run the same day
 * changes nothing and sends nothing. Every step appends to CompanySubscription.history (by null = the cron), writes an
 * AuditLog entry (actor = SYSTEM_ACTOR_ID, source "system"), invalidates the company's entitlements and tells the
 * company administrators (bell + push + email, before a suspension switches their accounts off).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import Plan from "@/db/models/Plan";
import User from "@/db/models/User";
import { SYSTEM_ACTOR_ID } from "@/db/repository/admin-commercial-common";
import { recordAuditLog } from "@/db/repository/audit";
import { syncCompanyStatusForLicence } from "@/db/repository/subscriptions";
import { withOptionalLock } from "@/lib/cron/optional-lock";
import { sendLicenceEmail, type LicenceEmailEvent } from "@/lib/email";
import { translate } from "@/lib/i18n/messages";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import type { LicenceStatus } from "@/lib/modules/resolve-entitlements";
import {
  RENEWAL_REMINDER_DAYS,
  cancelledExpiryDue,
  licenceCronSteps,
  renewalReminderDue,
  type LicenceCronInput,
} from "@/lib/modules/subscription-state";
import { localeOf, notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { TRIAL_PLAN_KEY } from "@/lib/trial/config";

type ObjectIdT = mongoose.Types.ObjectId;

export const LICENCE_LOCK_KEY = "cron:licences";
const LOCK_TTL_SECONDS = 300;
const DAY_MS = 86_400_000;
export const LICENCE_PAGE_LINK = "/settings/modules";

export type LicenceTotals = {
  subscriptions: number;
  pastDue: number;
  grace: number;
  suspended: number;
  expired: number;
  renewalReminders: number;
  notified: number;
  emailed: number;
  failed: number;
};

const emptyTotals = (): LicenceTotals => ({ subscriptions: 0, pastDue: 0, grace: 0, suspended: 0, expired: 0, renewalReminders: 0, notified: 0, emailed: 0, failed: 0 });

type SubscriptionRow = LicenceCronInput & { _id: ObjectIdT; companyId: ObjectIdT; planKey?: string | null };

function formatDay(date: Date | null, locale: NotifyLocale): string {
  if (!date) return "";
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

/** Active administrators of the company (the licence owners on the customer side). */
async function administratorIds(companyId: ObjectIdT): Promise<string[]> {
  const rows = await User.find({ companyId, role: "administrator", account_status: { $ne: "suspended" }, accessRevokedAt: null, invitationStatus: { $ne: "revoked" } })
    .select("_id")
    .limit(200)
    .lean<Array<{ _id: ObjectIdT }>>();
  return rows.map((row) => String(row._id));
}

/** Bell + push + email to the company administrators (never throws; counts in totals). */
async function tellAdministrators(params: {
  subscription: SubscriptionRow;
  companyName: string;
  event: LicenceEmailEvent;
  date: Date | null;
  accessEndsAt?: Date | null;
  planLabel?: string;
  totals: LicenceTotals;
}): Promise<void> {
  const { subscription, companyName, event, date, totals } = params;
  try {
    const result = await notifyUsers({
      companyId: subscription.companyId,
      userIds: await administratorIds(subscription.companyId),
      type: event === "renewal" ? "licence_renewal_reminder" : "licence_changed",
      entityType: "subscription",
      entityId: subscription._id,
      entityName: companyName,
      metadata: { event },
      link: LICENCE_PAGE_LINK,
      title: (locale) => translate(locale, "adminCommercial.licence.title"),
      message: (locale) => translate(locale, `adminCommercial.licence.${event}`, { date: formatDay(date, locale), accessEndsAt: formatDay(params.accessEndsAt ?? null, locale) }),
      push: true,
    });
    totals.notified += result.notified;
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
    for (const recipient of result.recipients) {
      if (!recipient.email) continue;
      const locale = localeOf(recipient.locale);
      try {
        // A licence notice is an account notice: sent whatever the recipient's email preference.
        await sendLicenceEmail({
          to: recipient.email,
          recipientName: recipient.name ?? "",
          companyName,
          event,
          date: formatDay(date, locale),
          accessEndsAt: formatDay(params.accessEndsAt ?? null, locale),
          planLabel: params.planLabel ?? "",
          link: `${appUrl}${LICENCE_PAGE_LINK}`,
          locale,
        });
        totals.emailed += 1;
      } catch (error) {
        totals.failed += 1;
        console.error("[licences] email failed", { companyId: String(subscription.companyId), event, error: error instanceof Error ? error.message : String(error) });
      }
    }
  } catch (error) {
    totals.failed += 1;
    console.error("[licences] notification failed", { companyId: String(subscription.companyId), event, error });
  }
}

async function audit(subscription: SubscriptionRow, from: unknown, to: unknown, action: "status_changed" | "updated", now: Date) {
  await recordAuditLog({
    entityType: "subscription",
    entityId: String(subscription.companyId),
    companyId: String(subscription.companyId),
    action,
    performedBy: SYSTEM_ACTOR_ID,
    fieldName: "subscription.licenceCron",
    oldValue: from,
    newValue: to,
    source: "system",
    performedAt: now,
  });
}

const EVENT_OF: Record<string, LicenceEmailEvent> = { trial_ended: "trial_ended", period_ended: "period_ended", grace_ended: "grace_ended" };

/** One licence at `now`: status steps, cancelled expiry, renewal reminder. Returns true when something changed. */
export async function runLicencePassForSubscription(subscription: SubscriptionRow, now: Date, totals: LicenceTotals = emptyTotals()): Promise<boolean> {
  const company = await Company.findOne({ _id: subscription.companyId, deletedAt: null }).select("_id name").lean<{ _id: ObjectIdT; name?: string } | null>();
  if (!company) return false;
  const companyName = company.name ?? "";
  const planLabel = subscription.planKey ? ((await Plan.findOne({ key: subscription.planKey }).select("name").lean<{ name?: { en?: string } } | null>())?.name?.en ?? subscription.planKey) : "";
  const periodEnd = subscription.currentPeriodEnd ?? subscription.trialEndsAt ?? null;
  const graceDays = typeof subscription.graceDays === "number" && subscription.graceDays > 0 ? subscription.graceDays : 0;
  const accessEndsAt = periodEnd ? new Date(periodEnd.getTime() + graceDays * DAY_MS) : null;
  let changed = false;

  for (const step of licenceCronSteps(subscription, now)) {
    const set: Record<string, unknown> = { status: step.to };
    if (step.to === "suspended") set.suspendedAt = now;
    const claimed = await CompanySubscription.updateOne(
      { _id: subscription._id, status: step.from },
      { $set: set, $push: { history: { at: now, by: null, action: `cron:${step.event}`, from: step.from, to: step.to } } }
    );
    if (claimed.modifiedCount !== 1) break; // another run moved it first: it also notified.
    changed = true;
    subscription = { ...subscription, status: step.to as LicenceStatus };
    await audit(subscription, step.from, step.to, "status_changed", now);
    if (step.to === "past_due") totals.pastDue += 1;
    if (step.to === "grace") totals.grace += 1;
    const event = EVENT_OF[step.event];
    const date = step.event === "trial_ended" ? (subscription.trialEndsAt ?? null) : step.event === "period_ended" ? periodEnd : accessEndsAt;
    // Before the suspension: updateCompanyStatus switches every member's account off.
    await tellAdministrators({ subscription, companyName, event, date, accessEndsAt, planLabel, totals });
    if (step.to === "suspended") {
      totals.suspended += 1;
      await syncCompanyStatusForLicence({ companyId: String(subscription.companyId), status: "suspended", actorId: SYSTEM_ACTOR_ID });
    }
  }

  const expiredEnd = cancelledExpiryDue(subscription, now);
  if (expiredEnd) {
    const claimed = await CompanySubscription.updateOne(
      { _id: subscription._id, status: "cancelled", cancelExpiredFor: { $ne: expiredEnd } },
      { $set: { cancelExpiredFor: expiredEnd }, $push: { history: { at: now, by: null, action: "cron:expired", from: "cancelled", to: { coreOnlySince: expiredEnd } } } }
    );
    if (claimed.modifiedCount === 1) {
      changed = true;
      totals.expired += 1;
      await audit(subscription, { status: "cancelled" }, { status: "cancelled", coreOnlySince: expiredEnd }, "updated", now);
      await tellAdministrators({ subscription, companyName, event: "expired", date: expiredEnd, planLabel, totals });
    }
  }

  const renewal = renewalReminderDue(subscription, now);
  if (renewal) {
    const claimed = await CompanySubscription.updateOne(
      { _id: subscription._id, status: "active", renewalDate: renewal, lastRenewalReminderFor: { $ne: renewal } },
      { $set: { lastRenewalReminderFor: renewal }, $push: { history: { at: now, by: null, action: "cron:renewal_reminder", from: null, to: { renewalDate: renewal } } } }
    );
    if (claimed.modifiedCount === 1) {
      changed = true;
      totals.renewalReminders += 1;
      await tellAdministrators({ subscription, companyName, event: "renewal", date: renewal, planLabel, totals });
    }
  }

  if (changed) await invalidateEntitlements(subscription.companyId);
  return changed;
}

/** Every licence that may need a step today (each candidate re-checked by the pure rules and the atomic claims). */
export async function runLicencePass(params: { now?: Date } = {}): Promise<{ ran: boolean; totals: LicenceTotals }> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const outcome = await withOptionalLock(LICENCE_LOCK_KEY, LOCK_TTL_SECONDS, async () => {
    const totals = emptyTotals();
    const renewalWindowEnd = new Date(now.getTime() + RENEWAL_REMINDER_DAYS * DAY_MS);
    const candidates = await CompanySubscription.find({
      // The universal free trial has its own pass (lib/cron/trial-pass.ts): read-only at the end, never suspended.
      planKey: { $ne: TRIAL_PLAN_KEY },
      $or: [
        { status: "trialing", trialEndsAt: { $lte: now } },
        { status: { $in: ["past_due", "grace", "cancelled"] } },
        { status: "active", source: { $ne: "stripe" }, renewalDate: { $gt: now, $lte: renewalWindowEnd } },
      ],
    })
      .select("_id companyId planKey status source trialEndsAt currentPeriodEnd renewalDate graceDays cancelAt cancelExpiredFor lastRenewalReminderFor")
      .limit(10_000)
      .lean<SubscriptionRow[]>();
    for (const subscription of candidates) {
      totals.subscriptions += 1;
      try {
        await runLicencePassForSubscription(subscription, now, totals);
      } catch (error) {
        totals.failed += 1;
        console.error("[licences] subscription pass failed", { companyId: String(subscription.companyId), error });
      }
    }
    return totals;
  });
  return outcome.ran ? { ran: true, totals: outcome.result } : { ran: false, totals: emptyTotals() };
}
