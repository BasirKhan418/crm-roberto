/**
 * Fleet & equipment (client request 18 Dec 2026): maintenance / inspection / insurance deadline reminders, run with the
 * calendar cron. A deadline is reminded once when its reminder day is reached (due date − lead days ≤ today): a bell
 * entry to the employees the resource is assigned to and to the planning managers. The send is claimed first with a
 * conditional update (notifiedAt), so repeated or concurrent runs never double-send. Changing the due date (the next
 * inspection) clears the mark, so the new date is reminded again. Archived resources and suspended / deleted
 * companies are skipped. Server-only.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import WorkshopResource from "@/db/models/WorkshopResource";
import { FLEET_LEAD_DAYS_MAX } from "@/lib/fleet/constants";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";

type ObjectIdT = mongoose.Types.ObjectId;
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

export type FleetDeadlineTotals = { notified: number; failed: number };

type Row = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  name: string;
  reference?: string | null;
  assignedUserIds?: ObjectIdT[];
  deadlines: Array<{ _id: ObjectIdT; kind: string; label?: string | null; dueDate: Date; leadDays?: number | null; notifiedAt?: Date | null }>;
};

const formatDay = (date: Date, locale: NotifyLocale) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(date);

/** True when the reminder day of the deadline is reached (whole UTC days: due dates are stored at 00:00 UTC). */
export function deadlineReminderDue(deadline: { dueDate: Date; leadDays?: number | null; notifiedAt?: Date | null }, now: Date): boolean {
  if (deadline.notifiedAt) return false;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(deadline.dueDate).getTime() - (deadline.leadDays ?? 30) * DAY_MS <= today;
}

export async function runFleetDeadlinePass(now: Date = new Date()): Promise<FleetDeadlineTotals> {
  const totals: FleetDeadlineTotals = { notified: 0, failed: 0 };
  const horizon = new Date(now.getTime() + (FLEET_LEAD_DAYS_MAX + 1) * DAY_MS);
  const rows = await WorkshopResource.find({ archivedAt: null, deadlines: { $elemMatch: { notifiedAt: null, dueDate: { $lte: horizon } } } })
    .select("_id companyId name reference assignedUserIds deadlines")
    .limit(BATCH)
    .lean<Row[]>();
  if (rows.length === 0) return totals;

  const companies = await Company.find({ _id: { $in: [...new Set(rows.map((row) => String(row.companyId)))] }, status: { $ne: "suspended" }, deletedAt: null })
    .select("_id featureFlags")
    .lean<Array<{ _id: ObjectIdT; featureFlags?: Record<string, boolean> }>>();
  const companyById = new Map(companies.map((row) => [String(row._id), row]));
  const managers = new Map<string, string[]>();

  for (const resource of rows) {
    const company = companyById.get(String(resource.companyId));
    if (!company) continue;
    for (const deadline of resource.deadlines) {
      if (!deadlineReminderDue(deadline, now)) continue;
      const claimed = await WorkshopResource.updateOne(
        { _id: resource._id, deadlines: { $elemMatch: { _id: deadline._id, notifiedAt: null, dueDate: deadline.dueDate } } },
        { $set: { "deadlines.$.notifiedAt": now } }
      );
      if (claimed.modifiedCount !== 1) continue;
      try {
        const key = String(company._id);
        if (!managers.has(key)) managers.set(key, await managerIdsFor(company._id, "planning", company.featureFlags as never));
        const dueDate = new Date(deadline.dueDate);
        const name = resource.reference ? `${resource.name} (${resource.reference})` : resource.name;
        const kind = (locale: NotifyLocale) => {
          const text = translate(locale, `fleet.deadlineKinds.${deadline.kind}`);
          return deadline.label ? `${text} — ${deadline.label}` : text;
        };
        await notifyUsers({
          companyId: company._id,
          userIds: [...new Set([...(resource.assignedUserIds ?? []).map(String), ...(managers.get(key) ?? [])])],
          type: "fleet_deadline",
          entityType: "fleet",
          entityId: resource._id,
          entityName: resource.name,
          metadata: { deadlineId: String(deadline._id), kind: deadline.kind, dueDate: dueDate.toISOString() },
          link: `/fleet/${resource._id}`,
          title: (locale) => translate(locale, "fleet.notification.title", { name }),
          message: (locale) => translate(locale, "fleet.notification.message", { kind: kind(locale), name, date: formatDay(dueDate, locale) }),
          push: true,
        });
        totals.notified += 1;
      } catch (error) {
        // Release the claim so the next run retries.
        await WorkshopResource.updateOne({ _id: resource._id, "deadlines._id": deadline._id, "deadlines.notifiedAt": now }, { $set: { "deadlines.$.notifiedAt": null } });
        totals.failed += 1;
        console.error("[fleet-deadlines] notification failed", error);
      }
    }
  }
  return totals;
}
