/**
 * Client spec 21 Dec 2026 §4.1 — reminders, never actions:
 *  - « Rappel automatique à cette date »: the day the retenue de garantie becomes releasable (PV de réception + its
 *    months, or the legacy fixed date), when something is still withheld → « Retenue de garantie à libérer ».
 *  - bank guarantee: BANK_GUARANTEE_REMINDER_DAYS before its expiry → « Garantie bancaire bientôt expirée ».
 * Each reminder is claimed first (the day it was sent for, on the schedule), so repeated or concurrent runs never send
 * it twice; a new PV / duration / expiry gives a new day and a new reminder. Server-only.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Project from "@/db/models/Project";
import { projectReceptionDay } from "@/db/repository/project-billing";
import { businessToday } from "@/lib/calendar/view";
import { formatCents } from "@/lib/construction/billing-ui";
import { retentionReleaseInfo } from "@/lib/construction/retention";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { daysUntil } from "@/lib/tenders/response";

type ObjectIdT = mongoose.Types.ObjectId;
const BATCH = 300;
/** Days before the bank guarantee expires when the managers are reminded. */
export const BANK_GUARANTEE_REMINDER_DAYS = 30;

export type RetentionReminderTotals = { notified: number; failed: number };

type ScheduleRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  retentionMode?: string | null;
  retentionMonths?: number | null;
  retentionReleaseDate?: Date | null;
  bankGuarantee?: { number?: string | null; bank?: string | null; expiryDate?: Date | null } | null;
  retentionReminderSentFor?: string | null;
  bankGuaranteeReminderSentFor?: string | null;
};

const dayOf = (date: Date | null | undefined) => (date ? new Date(date).toISOString().slice(0, 10) : null);
const formatDay = (day: string, locale: NotifyLocale) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00.000Z`));

/** True when the bank guarantee reminder is due today for that expiry (and was not sent for it yet). */
export function bankGuaranteeReminderDue(today: string, expiry: string | null, sentFor: string | null | undefined): boolean {
  if (!expiry || sentFor === expiry) return false;
  const days = daysUntil(today, expiry);
  return days >= 0 && days <= BANK_GUARANTEE_REMINDER_DAYS;
}

/** True when the release reminder is due today for that release day (and was not sent for it yet). */
export function retentionReminderDue(today: string, releaseDay: string | null, sentFor: string | null | undefined): boolean {
  return Boolean(releaseDay && releaseDay <= today && sentFor !== releaseDay);
}

async function withheldOn(companyId: ObjectIdT, projectId: ObjectIdT): Promise<number> {
  const rows = await Invoice.aggregate<{ total: number }>([
    { $match: { companyId, projectId, invoiceKind: { $in: ["progress", "final"] }, "retention.amount": { $gt: 0 }, "retention.releasedAt": null } },
    { $group: { _id: null, total: { $sum: "$retention.amount" } } },
  ]);
  return Math.max(0, Math.round(rows[0]?.total ?? 0));
}

export async function runRetentionReminderPass(now: Date = new Date()): Promise<RetentionReminderTotals> {
  const totals: RetentionReminderTotals = { notified: 0, failed: 0 };
  const today = businessToday(now);
  const rows = await InvoiceSchedule.find({
    $or: [
      { retentionMode: { $ne: "bank_guarantee" }, retentionPercent: { $gt: 0 } },
      { retentionMode: "bank_guarantee", "bankGuarantee.expiryDate": { $ne: null } },
    ],
  })
    .select("_id companyId projectId retentionMode retentionMonths retentionReleaseDate bankGuarantee retentionReminderSentFor bankGuaranteeReminderSentFor")
    .limit(BATCH * 10)
    .lean<ScheduleRow[]>();
  if (rows.length === 0) return totals;

  const companies = await Company.find({ _id: { $in: [...new Set(rows.map((row) => String(row.companyId)))] }, status: { $ne: "suspended" }, deletedAt: null })
    .select("_id featureFlags")
    .lean<Array<{ _id: ObjectIdT; featureFlags?: Record<string, boolean> }>>();
  const companyById = new Map(companies.map((row) => [String(row._id), row]));
  const managers = new Map<string, string[]>();
  const managersOf = async (company: { _id: ObjectIdT; featureFlags?: Record<string, boolean> }) => {
    const key = String(company._id);
    if (!managers.has(key)) managers.set(key, await managerIdsFor(company._id, "invoices", company.featureFlags as never));
    return managers.get(key) ?? [];
  };
  let handled = 0;

  for (const schedule of rows) {
    if (handled >= BATCH) break;
    const company = companyById.get(String(schedule.companyId));
    if (!company) continue;

    if (schedule.retentionMode === "bank_guarantee") {
      const expiry = dayOf(schedule.bankGuarantee?.expiryDate);
      if (!bankGuaranteeReminderDue(today, expiry, schedule.bankGuaranteeReminderSentFor)) continue;
      handled += 1;
      const claimed = await InvoiceSchedule.updateOne(
        { _id: schedule._id, companyId: schedule.companyId, bankGuaranteeReminderSentFor: schedule.bankGuaranteeReminderSentFor ?? null },
        { $set: { bankGuaranteeReminderSentFor: expiry } },
        { timestamps: false }
      );
      if (claimed.modifiedCount !== 1) continue;
      try {
        const project = await Project.findOne({ _id: schedule.projectId, companyId: schedule.companyId }).select("_id name number").lean<{ _id: ObjectIdT; name?: string; number?: string } | null>();
        const userIds = project ? await managersOf(company) : [];
        if (!project || userIds.length === 0) continue;
        const link = `/projects/${String(project._id)}?tab=billing`;
        const days = daysUntil(today, expiry!);
        await notifyUsers({
          companyId: company._id,
          userIds,
          type: "bank_guarantee_expiry",
          entityType: "invoiceSchedule",
          entityId: schedule._id,
          entityName: project.name ?? "",
          metadata: { link, expiryDate: expiry },
          link,
          title: (locale) => translate(locale, "billing.retentionReminders.guaranteeTitle", { days }),
          message: (locale) => translate(locale, "billing.retentionReminders.guaranteeBody", { project: project.name ?? "", date: formatDay(expiry!, locale), number: schedule.bankGuarantee?.number || "–" }),
          push: true,
        });
        totals.notified += 1;
      } catch (error) {
        await InvoiceSchedule.updateOne({ _id: schedule._id, companyId: schedule.companyId, bankGuaranteeReminderSentFor: expiry }, { $set: { bankGuaranteeReminderSentFor: schedule.bankGuaranteeReminderSentFor ?? null } }, { timestamps: false });
        totals.failed += 1;
        console.error("[retention-reminder] bank guarantee notification failed", error);
      }
      continue;
    }

    // Cheap check first: a release day is only possible with a duration (after the PV) or a legacy fixed date.
    if ((schedule.retentionMonths === null || schedule.retentionMonths === undefined) && !schedule.retentionReleaseDate) continue;
    const receptionDay = schedule.retentionMonths === null || schedule.retentionMonths === undefined ? null : await projectReceptionDay(schedule.companyId, schedule.projectId);
    const { releaseDay } = retentionReleaseInfo({ months: schedule.retentionMonths ?? null, receptionDay, legacyReleaseDay: dayOf(schedule.retentionReleaseDate) });
    if (!retentionReminderDue(today, releaseDay, schedule.retentionReminderSentFor)) continue;
    handled += 1;
    const withheld = await withheldOn(schedule.companyId, schedule.projectId);
    if (withheld <= 0) continue;
    const claimed = await InvoiceSchedule.updateOne(
      { _id: schedule._id, companyId: schedule.companyId, retentionReminderSentFor: schedule.retentionReminderSentFor ?? null },
      { $set: { retentionReminderSentFor: releaseDay } },
      { timestamps: false }
    );
    if (claimed.modifiedCount !== 1) continue;
    try {
      const project = await Project.findOne({ _id: schedule.projectId, companyId: schedule.companyId }).select("_id name number").lean<{ _id: ObjectIdT; name?: string; number?: string } | null>();
      const userIds = project ? await managersOf(company) : [];
      if (!project || userIds.length === 0) continue;
      const link = `/projects/${String(project._id)}?tab=billing`;
      await notifyUsers({
        companyId: company._id,
        userIds,
        type: "retention_release_due",
        entityType: "invoiceSchedule",
        entityId: schedule._id,
        entityName: project.name ?? "",
        metadata: { link, releaseDay, amount: withheld },
        link,
        title: (locale) => translate(locale, "billing.retentionReminders.releaseTitle", { project: project.name ?? "" }),
        message: (locale) => translate(locale, "billing.retentionReminders.releaseBody", { amount: formatCents(locale, withheld), date: formatDay(releaseDay!, locale) }),
        push: true,
      });
      totals.notified += 1;
    } catch (error) {
      await InvoiceSchedule.updateOne({ _id: schedule._id, companyId: schedule.companyId, retentionReminderSentFor: releaseDay }, { $set: { retentionReminderSentFor: schedule.retentionReminderSentFor ?? null } }, { timestamps: false });
      totals.failed += 1;
      console.error("[retention-reminder] release notification failed", error);
    }
  }
  return totals;
}
