/**
 * Client spec 21 Dec 2026 §2.2: reminder of a tender's submission deadline, 3 days and 1 day before (bell + push to
 * the person who imported it and to the tender managers). Only tenders still to answer (Reçu / En chiffrage) are
 * reminded. Each reminder is claimed first ($addToSet on response.deadlineReminders), so repeated or concurrent runs
 * never send it twice; changing the deadline clears the marks (updateTenderInfo). If a run is missed, the closest
 * reminder still due is sent once (2 days before → the "3 days" one). Server-only.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import TenderDocument from "@/db/models/TenderDocument";
import { businessToday } from "@/lib/calendar/view";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { daysUntil, TENDER_DEADLINE_REMINDER_DAYS } from "@/lib/tenders/response";

type ObjectIdT = mongoose.Types.ObjectId;
const DAY_MS = 86_400_000;
const BATCH = 300;

export type TenderDeadlineTotals = { notified: number; failed: number };

type Row = { _id: ObjectIdT; companyId: ObjectIdT; title: string; createdBy: ObjectIdT; response: { submissionDeadline: Date; deadlineReminders?: string[] } };

/** The reminder to send today (its number of days), or null. */
export function deadlineReminderToSend(today: string, deadline: string, sent: readonly string[]): number | null {
  const days = daysUntil(today, deadline);
  if (days < 0) return null;
  // The closest reminder whose day is reached (sorted ascending: 1 before 3).
  const due = [...TENDER_DEADLINE_REMINDER_DAYS].sort((a, b) => a - b).find((reminder) => days <= reminder);
  if (due === undefined || sent.includes(String(due))) return null;
  // A later reminder already sent covers the earlier ones (no "3 days" after the "1 day").
  if (sent.some((value) => Number(value) < due)) return null;
  return due;
}

const formatDay = (date: Date, locale: NotifyLocale) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(date);

export async function runTenderDeadlinePass(now: Date = new Date()): Promise<TenderDeadlineTotals> {
  const totals: TenderDeadlineTotals = { notified: 0, failed: 0 };
  const today = businessToday(now);
  const from = new Date(`${today}T00:00:00.000Z`);
  const horizon = new Date(from.getTime() + (Math.max(...TENDER_DEADLINE_REMINDER_DAYS) + 1) * DAY_MS);
  const rows = await TenderDocument.find({
    deletedAt: null,
    responseStatus: { $in: ["received", "pricing"] },
    "response.submissionDeadline": { $gte: from, $lt: horizon },
  })
    .select("_id companyId title createdBy response.submissionDeadline response.deadlineReminders")
    .limit(BATCH)
    .lean<Row[]>();
  if (rows.length === 0) return totals;

  const companies = await Company.find({ _id: { $in: [...new Set(rows.map((row) => String(row.companyId)))] }, status: { $ne: "suspended" }, deletedAt: null })
    .select("_id featureFlags")
    .lean<Array<{ _id: ObjectIdT; featureFlags?: Record<string, boolean> }>>();
  const companyById = new Map(companies.map((row) => [String(row._id), row]));
  const managers = new Map<string, string[]>();

  for (const tender of rows) {
    const company = companyById.get(String(tender.companyId));
    if (!company) continue;
    const deadline = new Date(tender.response.submissionDeadline);
    const reminder = deadlineReminderToSend(today, deadline.toISOString().slice(0, 10), tender.response.deadlineReminders ?? []);
    if (reminder === null) continue;
    const marker = String(reminder);
    const claimed = await TenderDocument.updateOne(
      { _id: tender._id, companyId: tender.companyId, "response.submissionDeadline": deadline, "response.deadlineReminders": { $ne: marker } },
      { $addToSet: { "response.deadlineReminders": marker } }
    );
    if (claimed.modifiedCount !== 1) continue;
    try {
      const key = String(company._id);
      if (!managers.has(key)) managers.set(key, await managerIdsFor(company._id, "tenders", company.featureFlags as never));
      const days = daysUntil(today, deadline.toISOString().slice(0, 10));
      const link = `/tenders/${tender._id}/respond`;
      await notifyUsers({
        companyId: company._id,
        userIds: [...new Set([String(tender.createdBy), ...(managers.get(key) ?? [])])],
        type: "tender_deadline",
        entityType: "tender",
        entityId: tender._id,
        entityName: tender.title,
        metadata: { link, deadline: deadline.toISOString(), reminder },
        link,
        title: (locale) =>
          days <= 1 ? translate(locale, "tenderResponse.deadline.notificationTitleOne") : translate(locale, "tenderResponse.deadline.notificationTitle", { days }),
        message: (locale) => translate(locale, "tenderResponse.deadline.notificationBody", { title: tender.title, date: formatDay(deadline, locale) }),
        push: true,
      });
      totals.notified += 1;
    } catch (error) {
      await TenderDocument.updateOne({ _id: tender._id, companyId: tender.companyId }, { $pull: { "response.deadlineReminders": marker } });
      totals.failed += 1;
      console.error("[tender-deadlines] notification failed", error);
    }
  }
  return totals;
}
