/**
 * Garage sector: maintenance reminder pass (run with the calendar cron, every minute).
 * An open reminder is notified once (effective due date − leadDays ≤ now; the effective due date is the estimated
 * date of the due mileage when it comes before the due date, requirements §13 "whichever comes first"): the bell entry to the company members who manage
 * clients (companyNotifiedAt claim), and, when notifyCustomer is set and the client has an email, one email to the
 * customer (customerNotifiedAt claim). Every send is claimed first with a conditional update, so repeated or
 * concurrent runs never double-send. Archived vehicles and suspended / deleted companies are skipped.
 * Server-only.
 */
import mongoose from "mongoose";

import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { sendVehicleReminderEmail } from "@/lib/email";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { formatMileage, vehicleLabel } from "@/lib/vehicles/format";

type ObjectIdT = mongoose.Types.ObjectId;
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;
/** The longest lead time the form allows; bounds the candidate query. */
const MAX_LEAD_DAYS = 365;

export type VehicleReminderTotals = { company: number; customer: number; failed: number };

type ReminderRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  vehicleId: ObjectIdT;
  clientId: ObjectIdT;
  kind: string;
  label?: string | null;
  dueDate: Date;
  dueMileageKm?: number | null;
  leadDays?: number | null;
  notifyCustomer?: boolean;
  companyNotifiedAt?: Date | null;
  customerNotifiedAt?: Date | null;
  customerSkippedAt?: Date | null;
};

const formatDay = (date: Date, locale: NotifyLocale) =>
  new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(date);

function kindText(locale: NotifyLocale, reminder: Pick<ReminderRow, "kind" | "label">): string {
  const kind = translate(locale, `vehicles.reminders.kinds.${reminder.kind}`);
  return reminder.label ? `${kind} (${reminder.label})` : kind;
}

export async function runVehicleReminderPass(now: Date = new Date()): Promise<VehicleReminderTotals> {
  const totals: VehicleReminderTotals = { company: 0, customer: 0, failed: 0 };
  const horizon = new Date(now.getTime() + MAX_LEAD_DAYS * DAY_MS);
  const candidates = await VehicleReminder.find({
    status: "open",
    $and: [
      { $or: [{ dueDate: { $lte: horizon } }, { estimatedDueDate: { $lte: horizon } }] },
      { $or: [{ companyNotifiedAt: null }, { notifyCustomer: true, customerNotifiedAt: null, customerSkippedAt: null }] },
    ],
    // Notification day reached: (estimatedDueDate ?? dueDate) − leadDays ≤ now.
    $expr: { $lte: [{ $ifNull: ["$estimatedDueDate", "$dueDate"] }, { $add: [now, { $multiply: [{ $ifNull: ["$leadDays", 14] }, DAY_MS] }] }] },
  })
    .sort({ dueDate: 1 })
    .limit(BATCH)
    .lean<ReminderRow[]>();
  const due = candidates;
  if (due.length === 0) return totals;

  const [vehicles, clients, companies] = await Promise.all([
    Vehicle.find({ _id: { $in: due.map((row) => row.vehicleId) }, archivedAt: null })
      .select("_id plate make model vin mileageKm")
      .lean<Array<{ _id: ObjectIdT; plate: string; make?: string | null; model?: string | null; vin?: string | null; mileageKm?: number | null }>>(),
    Client.find({ _id: { $in: due.map((row) => row.clientId) } })
      .select("_id fullName email")
      .lean<Array<{ _id: ObjectIdT; fullName?: string; email?: string | null }>>(),
    Company.find({ _id: { $in: due.map((row) => row.companyId) }, status: { $ne: "suspended" }, deletedAt: null })
      .select("_id name featureFlags")
      .lean<Array<{ _id: ObjectIdT; name?: string; featureFlags?: Record<string, boolean> }>>(),
  ]);
  const vehicleById = new Map(vehicles.map((row) => [String(row._id), row]));
  const clientById = new Map(clients.map((row) => [String(row._id), row]));
  const companyById = new Map(companies.map((row) => [String(row._id), row]));
  const managers = new Map<string, string[]>();

  for (const reminder of due) {
    const vehicle = vehicleById.get(String(reminder.vehicleId));
    const company = companyById.get(String(reminder.companyId));
    if (!vehicle || !company) continue;
    const label = vehicleLabel(vehicle);
    const dueDate = new Date(reminder.dueDate);

    if (!reminder.companyNotifiedAt) {
      const claimed = await VehicleReminder.updateOne({ _id: reminder._id, status: "open", companyNotifiedAt: null }, { $set: { companyNotifiedAt: now } });
      if (claimed.modifiedCount === 1) {
        try {
          const key = String(company._id);
          if (!managers.has(key)) managers.set(key, await managerIdsFor(company._id, "clients", company.featureFlags as never));
          await notifyUsers({
            companyId: company._id,
            userIds: managers.get(key) ?? [],
            type: "vehicle_reminder",
            entityType: "vehicle",
            entityId: vehicle._id,
            entityName: vehicle.plate,
            metadata: { reminderId: String(reminder._id), kind: reminder.kind, dueDate: dueDate.toISOString() },
            link: `/vehicles/${vehicle._id}`,
            title: (locale) => translate(locale, "vehicles.reminders.notification.title", { plate: vehicle.plate }),
            message: (locale) =>
              translate(locale, "vehicles.reminders.notification.message", {
                kind: kindText(locale, reminder),
                plate: vehicle.plate,
                vehicle: label || vehicle.plate,
                date: formatDay(dueDate, locale),
              }),
            push: true,
          });
          totals.company += 1;
        } catch (error) {
          totals.failed += 1;
          console.error("[vehicle-reminders] company notification failed", error);
        }
      }
    }

    const client = clientById.get(String(reminder.clientId));
    if (reminder.notifyCustomer && !reminder.customerNotifiedAt && !reminder.customerSkippedAt && !client?.email) {
      await VehicleReminder.updateOne({ _id: reminder._id, customerSkippedAt: null }, { $set: { customerSkippedAt: now } });
      continue;
    }
    if (reminder.notifyCustomer && !reminder.customerNotifiedAt && !reminder.customerSkippedAt && client?.email) {
      const claimed = await VehicleReminder.updateOne({ _id: reminder._id, status: "open", customerNotifiedAt: null }, { $set: { customerNotifiedAt: now } });
      if (claimed.modifiedCount !== 1) continue;
      // Customer emails are in French (the workshop's customer language; clients carry no language preference).
      const locale: NotifyLocale = "fr";
      try {
        await sendVehicleReminderEmail({
          to: client.email,
          clientName: client.fullName ?? "",
          companyName: company.name ?? "",
          companyId: company._id, // Client report 18 Dec 2026 (I16): the company logo, inline
          plate: vehicle.plate,
          vehicle: label,
          kind: kindText(locale, reminder),
          dueDate: formatDay(dueDate, locale),
          dueMileage: reminder.dueMileageKm ? formatMileage(reminder.dueMileageKm, locale) : null,
          locale,
        });
        totals.customer += 1;
      } catch (error) {
        // Release the claim so the next run retries the email.
        await VehicleReminder.updateOne({ _id: reminder._id, customerNotifiedAt: now }, { $set: { customerNotifiedAt: null } });
        totals.failed += 1;
        console.error("[vehicle-reminders] customer email failed", error);
      }
    }
  }
  return totals;
}
