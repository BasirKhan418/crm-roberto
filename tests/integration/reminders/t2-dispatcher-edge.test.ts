/**
 * M05/T2: dispatcher and notifier edges on top of reminders.test.ts (which covers delivery, two concurrent runs, email
 * retry +5 min → failed at 3, Redis lock skip + release, stale recovery of fresh rows):
 *  - stale "sending" rows: recovered to pending (attempts + 1) and delivered in the same run, failed when the recovery
 *    reaches the 3rd attempt, rows claimed < 10 min ago never stolen;
 *  - `limit` and the claim budget; three concurrent runs with small limits deliver every row exactly once;
 *  - the Redis lock is released even when the run throws;
 *  - notifyUsers never throws: a failing extra channel keeps the in-app records, an invalid entity id returns 0.
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import { notifyUsers, registerNotifyChannel } from "@/lib/notifications/notify";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const lockControl = vi.hoisted(() => ({ acquire: true, released: 0 }));
vi.mock("@/lib/cron/redis-lock", () => ({
  acquireLock: async () => lockControl.acquire,
  releaseLock: async () => {
    lockControl.released += 1;
  },
}));

import { runConstructionReminders } from "@/lib/reminders/dispatcher";

let A: Tenant;
const NOW = new Date("2026-12-07T05:00:00.000Z");

async function queue(count: number, over: Record<string, unknown> = {}) {
  return ScheduledNotification.insertMany(
    Array.from({ length: count }, (_, index) => ({
      companyId: A.companyId,
      userId: new mongoose.Types.ObjectId(A.technician.id),
      channel: "in_app",
      sendAt: new Date(NOW.getTime() - 60_000 + index),
      dedupeKey: `t2-edge:${index}:${Math.random()}`,
      payload: { title: "Rappel chantier", body: "Début 07:30", url: "/field" },
      ...over,
    }))
  );
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  lockControl.acquire = true;
  lockControl.released = 0;
  A = await seedTenant("Alpha T2 Dispatcher");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.REDIS_HOST;
  delete process.env.REDIS_PASSWORD;
});

describe("stale 'sending' rows", () => {
  it("a row claimed 11 minutes ago with no attempt yet goes back to pending and is delivered in the same run", async () => {
    const [row] = await queue(1, { status: "sending", claimedAt: new Date(NOW.getTime() - 11 * 60_000), attempts: 0 });
    const totals = await runConstructionReminders({ now: NOW });
    expect(totals).toMatchObject({ recovered: 1, claimed: 1, sent: 1 });
    expect(await ScheduledNotification.findOne({ _id: row._id }).lean()).toMatchObject({ status: "sent", attempts: 2, lastError: null });
  });

  it("a stale row reaching its 3rd attempt is failed, never delivered", async () => {
    const [row] = await queue(1, { status: "sending", claimedAt: new Date(NOW.getTime() - 30 * 60_000), attempts: 2 });
    const totals = await runConstructionReminders({ now: NOW });
    expect(totals).toMatchObject({ recovered: 1, claimed: 0, sent: 0 });
    expect(await ScheduledNotification.findOne({ _id: row._id }).lean()).toMatchObject({ status: "failed", attempts: 3, lastError: "stale_sending", claimedAt: null });
    expect(await Notification.countDocuments({ userId: A.technician.id })).toBe(0);
  });

  it("a row claimed 9 minutes ago belongs to a running run: left alone", async () => {
    const claimedAt = new Date(NOW.getTime() - 9 * 60_000);
    const [row] = await queue(1, { status: "sending", claimedAt });
    expect(await runConstructionReminders({ now: NOW })).toMatchObject({ recovered: 0, claimed: 0 });
    const stored = await ScheduledNotification.findOne({ _id: row._id }).lean<{ status: string; claimedAt: Date }>();
    expect(stored?.status).toBe("sending");
    expect(stored?.claimedAt.toISOString()).toBe(claimedAt.toISOString());
  });
});

describe("limits and concurrency", () => {
  it("a run claims at most `limit` rows, oldest first; the rest wait for the next run", async () => {
    const rows = await queue(5);
    expect(await runConstructionReminders({ now: NOW, limit: 2 })).toMatchObject({ claimed: 2, sent: 2 });
    const sent = await ScheduledNotification.find({ status: "sent" }).select("_id").lean<Array<{ _id: unknown }>>();
    expect(sent.map((row) => String(row._id)).sort()).toEqual([String(rows[0]._id), String(rows[1]._id)].sort());
    expect(await ScheduledNotification.countDocuments({ status: "pending" })).toBe(3);
  });

  it("rows due within the 30 s look-ahead are claimed, later ones are not", async () => {
    await queue(1, { sendAt: new Date(NOW.getTime() + 29_000) });
    await queue(1, { sendAt: new Date(NOW.getTime() + 31_000) });
    expect(await runConstructionReminders({ now: NOW })).toMatchObject({ claimed: 1 });
  });

  it("a spent claim budget stops before the first claim (stoppedEarly) and leaves every row pending", async () => {
    await queue(3);
    expect(await runConstructionReminders({ now: NOW, claimBudgetMs: -1 })).toMatchObject({ claimed: 0, stoppedEarly: true });
    expect(await ScheduledNotification.countDocuments({ status: "pending" })).toBe(3);
  });

  it("three concurrent runs with small limits deliver each of 7 rows exactly once", async () => {
    await queue(7);
    const runs = await Promise.all([1, 2, 3].map(() => runConstructionReminders({ now: NOW, limit: 3 })));
    expect(runs.reduce((sum, run) => sum + run.claimed, 0)).toBe(7);
    expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(7);
    expect(await ScheduledNotification.countDocuments({ status: "sent", attempts: 1 })).toBe(7);
    expect(await Notification.countDocuments({ userId: A.technician.id, type: "assignment_reminder" })).toBe(7);
  });
});

describe("Redis lock", () => {
  it("is released even when the run fails", async () => {
    process.env.REDIS_HOST = "127.0.0.1";
    process.env.REDIS_PASSWORD = "x";
    vi.spyOn(ScheduledNotification, "updateMany").mockRejectedValueOnce(new Error("mongo down"));
    await expect(runConstructionReminders({ now: NOW })).rejects.toThrow("mongo down");
    expect(lockControl.released).toBe(1);
  });
});

describe("notifyUsers never throws", () => {
  const input = () => ({
    companyId: A.companyId,
    userIds: [A.technician.id, null, undefined, "not-an-id"],
    type: "assignment_created" as const,
    entityType: "assignment" as const,
    entityId: new mongoose.Types.ObjectId(),
    entityName: "PRJ-1 · Rue de l'Église",
    link: "/field",
    title: (locale: "en" | "fr") => (locale === "fr" ? "Affecté" : "Assigned"),
    message: () => "Lundi",
  });

  it("a failing extra channel is logged; the bell entry and the Notification are kept", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    registerNotifyChannel(async () => {
      throw new Error("channel down");
    });
    const result = await notifyUsers(input());
    expect(result.notified).toBe(1);
    expect(await Notification.countDocuments({ userId: A.technician.id, type: "assignment_created" })).toBe(1);
    expect(await ActivityLog.countDocuments({ user: new mongoose.Types.ObjectId(A.technician.id), action: "assignment_created" })).toBe(1);
    expect(error).toHaveBeenCalledWith("[notify] channel failed", expect.objectContaining({ type: "assignment_created" }));
  });

  it("an invalid entity id returns 0 notified and writes nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await notifyUsers({ ...input(), entityId: "not-an-object-id" });
    expect(result).toEqual({ notified: 0, recipients: [] });
    expect(await Notification.countDocuments({})).toBe(0);
    expect(error).toHaveBeenCalledWith("[notify] failed", expect.objectContaining({ type: "assignment_created" }));
  });

  it("nobody to notify (excluded actor, other company, empty list) → 0 without any write", async () => {
    const other = await seedTenant("Beta T2 Dispatcher");
    expect((await notifyUsers({ ...input(), userIds: [A.technician.id], excludeUserId: A.technician.id })).notified).toBe(0);
    expect((await notifyUsers({ ...input(), userIds: [other.technician.id] })).notified).toBe(0);
    expect((await notifyUsers({ ...input(), userIds: [] })).notified).toBe(0);
    expect(await Notification.countDocuments({})).toBe(0);
  });
});
