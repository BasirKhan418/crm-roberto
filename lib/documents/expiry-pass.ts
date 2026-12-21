/**
 * Client spec 21 Dec 2026 §2.6: reminder before a company administrative document expires (insurance, AED / ACD /
 * CCSS certificates): 30 days and 7 days before, bell + push to the people who manage documents. Each reminder is
 * claimed first ($addToSet on expiryReminders), so repeated or concurrent runs never send it twice; a new expiry date
 * clears the marks (updateDocument). If a run is missed, the closest reminder still due is sent once. Server-only.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import { businessToday } from "@/lib/calendar/view";
import { ADMIN_DOCUMENT_REMINDER_DAYS } from "@/lib/documents/constants";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { daysUntil } from "@/lib/tenders/response";

type ObjectIdT = mongoose.Types.ObjectId;
const DAY_MS = 86_400_000;
const BATCH = 300;

export type DocumentExpiryTotals = { notified: number; failed: number };

type Row = { _id: ObjectIdT; companyId: ObjectIdT; name: string; adminType: string; expiresAt: Date; expiryReminders?: string[] };

/** The reminder to send today (30 or 7), or null. */
export function expiryReminderToSend(today: string, expiry: string, sent: readonly string[]): number | null {
  const days = daysUntil(today, expiry);
  if (days < 0) return null;
  const due = [...ADMIN_DOCUMENT_REMINDER_DAYS].sort((a, b) => a - b).find((reminder) => days <= reminder);
  if (due === undefined || sent.includes(String(due))) return null;
  if (sent.some((value) => Number(value) < due)) return null;
  return due;
}

const formatDay = (date: Date, locale: NotifyLocale) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(date);

export async function runDocumentExpiryPass(now: Date = new Date()): Promise<DocumentExpiryTotals> {
  const totals: DocumentExpiryTotals = { notified: 0, failed: 0 };
  const today = businessToday(now);
  const from = new Date(`${today}T00:00:00.000Z`);
  const horizon = new Date(from.getTime() + (Math.max(...ADMIN_DOCUMENT_REMINDER_DAYS) + 1) * DAY_MS);
  const rows = await DocumentModel.find({ deletedAt: null, adminType: { $type: "string" }, expiresAt: { $gte: from, $lt: horizon } })
    .select("_id companyId name adminType expiresAt expiryReminders")
    .limit(BATCH)
    .lean<Row[]>();
  if (rows.length === 0) return totals;

  const companies = await Company.find({ _id: { $in: [...new Set(rows.map((row) => String(row.companyId)))] }, status: { $ne: "suspended" }, deletedAt: null })
    .select("_id featureFlags")
    .lean<Array<{ _id: ObjectIdT; featureFlags?: Record<string, boolean> }>>();
  const companyById = new Map(companies.map((row) => [String(row._id), row]));
  const managers = new Map<string, string[]>();

  for (const document of rows) {
    const company = companyById.get(String(document.companyId));
    if (!company) continue;
    const expiry = new Date(document.expiresAt);
    const reminder = expiryReminderToSend(today, expiry.toISOString().slice(0, 10), document.expiryReminders ?? []);
    if (reminder === null) continue;
    const marker = String(reminder);
    const claimed = await DocumentModel.updateOne(
      { _id: document._id, companyId: document.companyId, expiresAt: expiry, expiryReminders: { $ne: marker } },
      { $addToSet: { expiryReminders: marker } },
      { timestamps: false }
    );
    if (claimed.modifiedCount !== 1) continue;
    try {
      const key = String(company._id);
      if (!managers.has(key)) managers.set(key, await managerIdsFor(company._id, "documents", company.featureFlags as never));
      const userIds = managers.get(key) ?? [];
      if (userIds.length === 0) continue;
      const days = daysUntil(today, expiry.toISOString().slice(0, 10));
      const link = "/profile#company-documents";
      await notifyUsers({
        companyId: company._id,
        userIds,
        type: "company_document_expiry",
        entityType: "document",
        entityId: document._id,
        entityName: document.name,
        metadata: { link, expiresAt: expiry.toISOString(), reminder, adminType: document.adminType },
        link,
        title: (locale) => translate(locale, "companyDocuments.expiry.notificationTitle", { days }),
        message: (locale) => translate(locale, "companyDocuments.expiry.notificationBody", { name: document.name, date: formatDay(expiry, locale) }),
        push: true,
      });
      totals.notified += 1;
    } catch (error) {
      await DocumentModel.updateOne({ _id: document._id, companyId: document.companyId }, { $pull: { expiryReminders: marker } }, { timestamps: false });
      totals.failed += 1;
      console.error("[document-expiry] notification failed", error);
    }
  }
  return totals;
}
