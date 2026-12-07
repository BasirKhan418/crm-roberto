/**
 * Daily pass of the universal free trial (run with the licence pass: /api/cron/licences and /api/cron/reminders).
 *
 * 1. Reminders: before the end, on the configured days (PlatformSettings trial.reminderDaysBefore, e.g. 7 / 3 / 1),
 *    the company administrators get a bell + email ("your trial ends in N days, subscribe to keep going"). Each day
 *    is sent once (Company.trial.remindersSent, claimed atomically).
 * 2. Expiry: the end date passed → trial "expired": the workspace becomes read-only (lib/company-route-access.ts),
 *    nothing is deleted; the data is kept for trial.retentionDays (retentionEndsAt) and the administrators are told.
 * 3. Retention: when the Super Admin enabled deleteAfterRetention, a warning 7 days before the retention end, then
 *    the workspace is closed (company suspended and soft-deleted: hidden everywhere, the records stay in the
 *    database). Without it, an expired workspace waits for the subscription forever.
 * 4. The daily commercial snapshot (MRR, paying companies, running trials) for the revenue evolution chart.
 *
 * Idempotent: every step claims its marker with a conditional update, so a second run the same day does nothing.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import User from "@/db/models/User";
import { SYSTEM_ACTOR_ID } from "@/db/repository/admin-commercial-common";
import { recordAuditLog } from "@/db/repository/audit";
import { recordDailyMetricSnapshot } from "@/db/repository/commercial-metrics";
import { getPlatformSettings } from "@/db/repository/platform-settings";
import { clearTrialCache } from "@/db/repository/trial";
import { appBaseUrlFromEnv, sendPlatformEmail } from "@/emails/platform/platformEmails";
import { withOptionalLock } from "@/lib/cron/optional-lock";
import { translate } from "@/lib/i18n/messages";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { localeOf, notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { dueTrialReminder, trialDaysLeft } from "@/lib/trial/config";
import { SUBSCRIBE_PATH } from "@/lib/trial/http";

type ObjectIdT = mongoose.Types.ObjectId;

export const TRIAL_LOCK_KEY = "cron:trials";
const LOCK_TTL_SECONDS = 300;
const DAY_MS = 86_400_000;
const DELETION_WARNING_DAYS = 7;

export type TrialTotals = { reminders: number; expired: number; deletionWarnings: number; closed: number; emailed: number; failed: number; snapshot: boolean };
const emptyTotals = (): TrialTotals => ({ reminders: 0, expired: 0, deletionWarnings: 0, closed: 0, emailed: 0, failed: 0, snapshot: false });

type TrialCompanyRow = {
  _id: ObjectIdT;
  name?: string;
  trial?: { status: string; startedAt: Date; endsAt: Date; retentionEndsAt?: Date | null; remindersSent?: number[]; deletionWarningSentAt?: Date | null } | null;
};

type TrialEvent = "reminder" | "expired" | "deletionWarning";

function formatDay(date: Date | null | undefined, locale: NotifyLocale): string {
  if (!date) return "";
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

async function administratorIds(companyId: ObjectIdT): Promise<string[]> {
  const rows = await User.find({ companyId, role: "administrator", account_status: { $ne: "suspended" }, accessRevokedAt: null, invitationStatus: { $ne: "revoked" } })
    .select("_id")
    .limit(200)
    .lean<Array<{ _id: ObjectIdT }>>();
  return rows.map((row) => String(row._id));
}

/** Bell + email to the company administrators (never throws). */
async function tellAdministrators(company: TrialCompanyRow, event: TrialEvent, values: { days?: number; date?: Date | null }, totals: TrialTotals): Promise<void> {
  try {
    const params = (locale: NotifyLocale) => ({ company: company.name ?? "", days: values.days ?? 0, date: formatDay(values.date ?? null, locale) });
    const result = await notifyUsers({
      companyId: company._id,
      userIds: await administratorIds(company._id),
      type: "licence_changed",
      entityType: "subscription",
      entityId: company._id,
      entityName: company.name ?? "",
      metadata: { event: `trial_${event}`, days: values.days ?? null },
      link: SUBSCRIBE_PATH,
      title: (locale) => translate(locale, `trial.notice.${event}.title`, params(locale)),
      message: (locale) => translate(locale, `trial.notice.${event}.message`, params(locale)),
      push: true,
    });
    for (const recipient of result.recipients) {
      if (!recipient.email) continue;
      const locale = localeOf(recipient.locale);
      try {
        await sendPlatformEmail({
          to: recipient.email,
          locale,
          kind: `trial_${event}`,
          params: { name: recipient.name ?? "", ...params(locale) },
          cta: { url: `${appBaseUrlFromEnv()}${SUBSCRIBE_PATH}` },
        });
        totals.emailed += 1;
      } catch (error) {
        totals.failed += 1;
        console.error("[trials] email failed", { companyId: String(company._id), event, error: error instanceof Error ? error.message : String(error) });
      }
    }
  } catch (error) {
    totals.failed += 1;
    console.error("[trials] notification failed", { companyId: String(company._id), event, error });
  }
}

async function audit(companyId: ObjectIdT, action: "trial_reminder_sent" | "trial_expired" | "company_purged", value: unknown, now: Date) {
  await recordAuditLog({
    entityType: "subscription",
    entityId: String(companyId),
    companyId: String(companyId),
    action,
    performedBy: SYSTEM_ACTOR_ID,
    fieldName: "trial",
    newValue: value,
    source: "system",
    performedAt: now,
  }).catch((error) => console.error("[trials] audit failed", error));
}

export async function runTrialPassForCompany(company: TrialCompanyRow, now: Date, totals: TrialTotals = emptyTotals()): Promise<boolean> {
  const trial = company.trial;
  if (!trial) return false;
  const settings = await getPlatformSettings();
  let changed = false;

  if (trial.status === "active" && new Date(trial.endsAt).getTime() > now.getTime()) {
    const day = dueTrialReminder({ endsAt: new Date(trial.endsAt), now, reminderDaysBefore: settings.trial.reminderDaysBefore, remindersSent: trial.remindersSent ?? [] });
    if (day !== null) {
      // Overdue larger reminders are marked too: one email per pass, never a burst after a cron outage.
      const skipped = settings.trial.reminderDaysBefore.filter((value) => value >= day);
      const claimed = await Company.updateOne(
        { _id: company._id, "trial.status": "active", "trial.remindersSent": { $ne: day } },
        { $addToSet: { "trial.remindersSent": { $each: skipped } } }
      );
      if (claimed.modifiedCount === 1) {
        changed = true;
        totals.reminders += 1;
        await audit(company._id, "trial_reminder_sent", { daysBefore: day }, now);
        await tellAdministrators(company, "reminder", { days: trialDaysLeft(trial.endsAt, now), date: trial.endsAt }, totals);
      }
    }
    return changed;
  }

  if (trial.status === "active") {
    const retentionEndsAt = new Date(now.getTime() + settings.trial.retentionDays * DAY_MS);
    const claimed = await Company.updateOne(
      { _id: company._id, "trial.status": "active", "trial.endsAt": { $lte: now } },
      { $set: { "trial.status": "expired", "trial.expiredAt": now, "trial.retentionEndsAt": retentionEndsAt } }
    );
    if (claimed.modifiedCount === 1) {
      changed = true;
      totals.expired += 1;
      clearTrialCache(company._id);
      await invalidateEntitlements(company._id);
      await audit(company._id, "trial_expired", { endsAt: trial.endsAt, retentionEndsAt }, now);
      await tellAdministrators(company, "expired", { date: settings.trial.deleteAfterRetention ? retentionEndsAt : null }, totals);
    }
    return changed;
  }

  if (trial.status === "expired" && settings.trial.deleteAfterRetention && trial.retentionEndsAt) {
    const retentionEnd = new Date(trial.retentionEndsAt);
    if (!trial.deletionWarningSentAt && retentionEnd.getTime() - now.getTime() <= DELETION_WARNING_DAYS * DAY_MS && retentionEnd.getTime() > now.getTime()) {
      const claimed = await Company.updateOne({ _id: company._id, "trial.status": "expired", "trial.deletionWarningSentAt": null }, { $set: { "trial.deletionWarningSentAt": now } });
      if (claimed.modifiedCount === 1) {
        changed = true;
        totals.deletionWarnings += 1;
        await tellAdministrators(company, "deletionWarning", { date: retentionEnd }, totals);
      }
    }
    if (retentionEnd.getTime() <= now.getTime()) {
      // Closed, never physically erased: suspended + soft-deleted (the Super Admin can still restore it in MongoDB).
      const claimed = await Company.updateOne(
        { _id: company._id, "trial.status": "expired", deletedAt: null },
        { $set: { status: "suspended", suspendedAt: now, deletedAt: now } }
      );
      if (claimed.modifiedCount === 1) {
        changed = true;
        totals.closed += 1;
        await User.updateMany({ companyId: company._id, role: { $ne: "super_admin" }, account_status: { $ne: "suspended" } }, { $set: { account_status: "suspended", suspendedWithCompany: true } });
        clearTrialCache(company._id);
        await invalidateEntitlements(company._id);
        await audit(company._id, "company_purged", { retentionEndsAt: retentionEnd }, now);
      }
    }
  }
  return changed;
}

export async function runTrialPass(params: { now?: Date } = {}): Promise<{ ran: boolean; totals: TrialTotals }> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const outcome = await withOptionalLock(TRIAL_LOCK_KEY, LOCK_TTL_SECONDS, async () => {
    const totals = emptyTotals();
    const companies = await Company.find({ deletedAt: null, "trial.status": { $in: ["active", "expired"] } })
      .select("_id name trial")
      .limit(20_000)
      .lean<TrialCompanyRow[]>();
    for (const company of companies) {
      try {
        await runTrialPassForCompany(company, now, totals);
      } catch (error) {
        totals.failed += 1;
        console.error("[trials] company pass failed", { companyId: String(company._id), error });
      }
    }
    try {
      await recordDailyMetricSnapshot(now);
      totals.snapshot = true;
    } catch (error) {
      totals.failed += 1;
      console.error("[trials] metric snapshot failed", error);
    }
    return totals;
  });
  return outcome.ran ? { ran: true, totals: outcome.result } : { ran: false, totals: emptyTotals() };
}
