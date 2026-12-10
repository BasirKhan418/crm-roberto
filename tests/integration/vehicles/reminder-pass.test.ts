/**
 * Garage sector: the maintenance reminder pass (run with the calendar cron every minute).
 * - on the notification day (due date − lead days) the members who manage clients get one bell notification;
 * - with "email the customer", the customer gets one email (French, the vehicle and due date in it);
 * - repeated and concurrent runs never send twice; reminders not yet due, closed or of an archived vehicle wait;
 * - a customer without an email is skipped once (no retry loop).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Notification from "@/db/models/Notification";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { runCalendarReminderPass } from "@/lib/calendar/reminder-pass";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { runVehicleReminderPass } from "@/lib/vehicles/reminder-pass";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const NOW = new Date("2026-12-11T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const plain = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ");

let A: Tenant;
let vehicleId: mongoose.Types.ObjectId;
let clientId: mongoose.Types.ObjectId;
let silentClientId: mongoose.Types.ObjectId;

async function reminder(fields: Record<string, unknown> = {}) {
  return VehicleReminder.create({
    companyId: A.companyId,
    vehicleId,
    clientId,
    kind: "service",
    dueDate: new Date(NOW.getTime() + 10 * DAY),
    leadDays: 14,
    createdBy: new mongoose.Types.ObjectId(A.admin.id),
    ...fields,
  });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  A = await seedTenant("Garage Alpha");
  clientId = (await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean.martin@client.test" }))._id as mongoose.Types.ObjectId;
  silentClientId = (await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Sans Email" }))._id as mongoose.Types.ObjectId;
  await (await import("@/db/models/Client")).default.updateOne({ _id: silentClientId }, { $set: { email: null } });
  vehicleId = (
    await Vehicle.create({ companyId: A.companyId, clientId, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio V", createdBy: new mongoose.Types.ObjectId(A.admin.id) })
  )._id as mongoose.Types.ObjectId;
});

describe("vehicle reminder pass", () => {
  it("notifies the workshop once and emails the customer once on the notification day", async () => {
    const due = await reminder({ notifyCustomer: true, dueMileageKm: 60000 });

    const first = await runVehicleReminderPass(NOW);
    expect(first).toEqual({ company: 1, customer: 1, failed: 0 });

    const notifications = await Notification.find({ companyId: A.companyId, type: "vehicle_reminder" }).lean<Array<{ userId: mongoose.Types.ObjectId; link: string; title: string }>>();
    expect(notifications.map((row) => String(row.userId))).toContain(A.admin.id);
    expect(notifications.every((row) => row.link === `/vehicles/${vehicleId}`)).toBe(true);
    expect(await ActivityLog.countDocuments({ companyId: A.companyId, action: "vehicle_reminder", entityType: "vehicle" })).toBe(notifications.length);

    const mails = getOutbox().filter((message) => message.to.includes("jean.martin@client.test"));
    expect(mails).toHaveLength(1);
    expect(plain(mails[0].subject)).toBe("Entretien / révision à prévoir pour votre véhicule AB-123-CD");
    expect(plain(mails[0].html)).toContain("Renault Clio V");
    expect(plain(mails[0].html)).toContain("21 décembre 2026");
    expect(plain(mails[0].html)).toContain("60 000 km");

    const stored = await VehicleReminder.findById(due._id).lean<{ companyNotifiedAt: Date; customerNotifiedAt: Date }>();
    expect(stored!.companyNotifiedAt).toEqual(NOW);
    expect(stored!.customerNotifiedAt).toEqual(NOW);

    // Repeated and concurrent runs send nothing more.
    const again = await Promise.all([runVehicleReminderPass(NOW), runVehicleReminderPass(new Date(NOW.getTime() + 60000))]);
    expect(again).toEqual([
      { company: 0, customer: 0, failed: 0 },
      { company: 0, customer: 0, failed: 0 },
    ]);
    expect(await Notification.countDocuments({ type: "vehicle_reminder" })).toBe(notifications.length);
    expect(getOutbox().filter((message) => message.to.includes("jean.martin@client.test"))).toHaveLength(1);
  });

  it("waits for the notification day; closed reminders and archived vehicles are never notified", async () => {
    await reminder({ dueDate: new Date(NOW.getTime() + 20 * DAY), leadDays: 14 });
    await reminder({ status: "done" });
    await reminder({ status: "cancelled" });
    expect(await runVehicleReminderPass(NOW)).toEqual({ company: 0, customer: 0, failed: 0 });
    // Six days later the first one reaches its notification day.
    expect((await runVehicleReminderPass(new Date(NOW.getTime() + 6 * DAY))).company).toBe(1);

    await reminder({ dueDate: new Date(NOW.getTime() + DAY) });
    await Vehicle.updateOne({ _id: vehicleId }, { $set: { archivedAt: NOW } });
    expect(await runVehicleReminderPass(new Date(NOW.getTime() + 6 * DAY))).toEqual({ company: 0, customer: 0, failed: 0 });
  });

  it("skips the customer email once when the customer has no email address (the workshop is still notified)", async () => {
    const due = await reminder({ clientId: silentClientId, notifyCustomer: true });
    expect(await runVehicleReminderPass(NOW)).toEqual({ company: 1, customer: 0, failed: 0 });
    const stored = await VehicleReminder.findById(due._id).lean<{ customerNotifiedAt: Date | null; customerSkippedAt: Date | null }>();
    expect(stored!.customerNotifiedAt).toBeNull();
    expect(stored!.customerSkippedAt).toEqual(NOW);
    expect(getOutbox()).toHaveLength(0);
  });

  it("runs as part of the calendar cron pass", async () => {
    await reminder({ notifyCustomer: true });
    const totals = await runCalendarReminderPass(NOW);
    expect(totals.vehicleReminders).toBe(2);
    expect(await VehicleReminder.countDocuments({ companyNotifiedAt: NOW, customerNotifiedAt: NOW })).toBe(1);
  });
});
