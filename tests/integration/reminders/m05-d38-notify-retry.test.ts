/**
 * M05-D38: a push / in-app reminder whose notifier write fails (transient database error) is retried like an email
 * (+5 min, failed at the 3rd attempt) instead of being cancelled as "recipient_inactive"; an inactive recipient is
 * still cancelled.
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import User from "@/db/models/User";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

vi.mock("@/lib/cron/redis-lock", () => ({ acquireLock: async () => true, releaseLock: async () => undefined }));

import { runConstructionReminders } from "@/lib/reminders/dispatcher";

let A: Tenant;
const NOW = new Date("2026-12-07T05:00:00.000Z");

async function queueOne(channel: "in_app" | "push") {
  const [row] = await ScheduledNotification.insertMany([
    {
      companyId: A.companyId,
      userId: new mongoose.Types.ObjectId(A.technician.id),
      channel,
      sendAt: new Date(NOW.getTime() - 60_000),
      dedupeKey: `d38:${channel}:${Math.random()}`,
      payload: { title: "Rappel chantier", body: "Début 07:30", url: "/field" },
    },
  ]);
  return row;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha D38");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
});
afterEach(() => vi.restoreAllMocks());

describe("notifier failure during dispatch (M05-D38)", () => {
  it.each([["in_app" as const], ["push" as const]])("%s: a failed write is retried 5 minutes later, then delivered", async (channel) => {
    const row = await queueOne(channel);
    const insert = vi.spyOn(ActivityLog, "insertMany").mockRejectedValueOnce(new Error("transient write error"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const first = await runConstructionReminders({ now: NOW });
    expect(first).toMatchObject({ claimed: 1, sent: 0, retried: 1, cancelled: 0 });
    const pending = await ScheduledNotification.findOne({ _id: row._id }).lean();
    expect(pending).toMatchObject({ status: "pending", attempts: 1, lastError: "notify_failed" });
    expect(pending?.sendAt.getTime()).toBe(NOW.getTime() + 5 * 60_000);
    expect(await Notification.countDocuments({ userId: A.technician.id })).toBe(0);

    insert.mockRestore();
    const second = await runConstructionReminders({ now: new Date(NOW.getTime() + 5 * 60_000) });
    expect(second).toMatchObject({ claimed: 1, sent: 1 });
    expect(await ScheduledNotification.findOne({ _id: row._id }).lean()).toMatchObject({ status: "sent", attempts: 2, lastError: null });
    expect(await Notification.countDocuments({ userId: A.technician.id })).toBe(1);
  });

  it("fails for good at the 3rd failed attempt", async () => {
    const row = await queueOne("in_app");
    vi.spyOn(ActivityLog, "insertMany").mockRejectedValue(new Error("database down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await runConstructionReminders({ now: new Date(NOW.getTime() + attempt * 5 * 60_000) });
    }
    expect(await ScheduledNotification.findOne({ _id: row._id }).lean()).toMatchObject({ status: "failed", attempts: 3, lastError: "notify_failed" });
  });

  it("a recipient deactivated before dispatch is still cancelled as inactive (not retried)", async () => {
    const row = await queueOne("push");
    await User.updateOne({ _id: A.technician.id }, { $set: { account_status: "suspended" } });
    const totals = await runConstructionReminders({ now: NOW });
    expect(totals).toMatchObject({ claimed: 1, sent: 0, retried: 0, cancelled: 1 });
    expect(await ScheduledNotification.findOne({ _id: row._id }).lean()).toMatchObject({ status: "cancelled", lastError: "recipient_inactive" });
  });
});
