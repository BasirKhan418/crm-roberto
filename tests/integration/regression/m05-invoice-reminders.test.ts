/**
 * M05/T8 regression: the M00–M04 invoice reminder cron is unaffected by M05 and the bell still shows invoice
 * reminders next to the M05 site reminders:
 *  - GET /api/cron/reminders (real route handler) sends the soft reminder of an unpaid invoice 10 days overdue: email
 *    in the outbox, ReminderLog, invoice reminderState level 1, bell entry "invoice_reminder_sent";
 *  - a construction dispatcher run (M05) afterwards leaves it untouched and adds its own assignment reminder;
 *  - GET /api/activity (the bell feed) lists both, unread, for the company owner;
 *  - a second invoice cron run sends nothing new (idempotent).
 * It found M05-D41: an invoice with the schema default reminderState null failed its first automatic reminder.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Company from "@/db/models/Company";
import Invoice from "@/db/models/Invoice";
import ReminderLog from "@/db/models/ReminderLog";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeInvoice } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

vi.mock("@/lib/cron/redis-lock", () => ({ acquireLock: async () => true, releaseLock: async () => undefined }));
const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as invoiceCron } from "@/app/api/cron/reminders/route";
import { GET as activityFeed } from "@/app/api/activity/route";
import { runConstructionReminders } from "@/lib/reminders/dispatcher";

const SECRET = "t8-cron-secret";
let previousSecret: string | undefined;
let A: Tenant;
let invoiceId: string;

const cronRequest = () => new NextRequest(new URL("/api/cron/reminders", "http://localhost"), { method: "GET", headers: { authorization: `Bearer ${SECRET}` } });

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
  await clearDb();
  clearOutbox();
  A = await seedTenant("Alpha T8 Regression");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, email: "client-t8@example.test" });
  const invoice = await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "issued", sequence: 1 });
  invoiceId = String(invoice._id);
  await Invoice.updateOne({ _id: invoice._id }, { $set: { dueDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), status: "unpaid" } });
});
afterEach(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

describe("invoice reminders after M05 (T8)", () => {
  it("the invoice cron still sends, the M05 dispatcher leaves it alone, and the bell lists both", async () => {
    expect((await invoiceCron(request("/api/cron/reminders", "GET"))).status).toBe(401);

    const response = await invoiceCron(cronRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.totals.reminder).toMatchObject({ sent: 1, failed: 0 });
    expect(getOutbox().filter((message) => message.to.includes("client-t8@example.test"))).toHaveLength(1);
    expect(await ReminderLog.countDocuments({ invoiceId, status: "sent", level: 1 })).toBe(1);
    expect((await Invoice.findOne({ _id: invoiceId }).lean<{ reminderState: { level: number } }>())?.reminderState.level).toBe(1);

    // M05: a due site reminder of the same company is dispatched in the same window.
    await ScheduledNotification.create({
      companyId: A.companyId,
      userId: new mongoose.Types.ObjectId(A.admin.id),
      channel: "in_app",
      sendAt: new Date(Date.now() - 60_000),
      dedupeKey: "t8:site-reminder",
      payload: { title: "Rappel chantier", body: "Début 07:30", url: "/field" },
    });
    const totals = await runConstructionReminders({ now: new Date() });
    expect(totals).toMatchObject({ claimed: 1, sent: 1 });
    expect(await ReminderLog.countDocuments({ invoiceId })).toBe(1);
    expect((await Invoice.findOne({ _id: invoiceId }).lean<{ reminderState: { level: number } }>())?.reminderState.level).toBe(1);

    session.user = { id: A.admin.id, name: "Admin", email: "admin@t8.test", role: "administrator", companyId: String(A.companyId) };
    const feed = await (await activityFeed(request("/api/activity?isRead=false&limit=20", "GET"))).json();
    const actions = (feed.data as Array<{ action: string; entityId?: string }>).map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(["invoice_reminder_sent", "assignment_reminder"]));
    expect(feed.unreadCount).toBeGreaterThanOrEqual(2);
    expect(await ActivityLog.countDocuments({ action: "invoice_reminder_sent", entityId: invoiceId })).toBe(1);

    const again = await (await invoiceCron(cronRequest())).json();
    expect(again.totals.reminder.sent).toBe(0);
    expect(getOutbox().filter((message) => message.to.includes("client-t8@example.test"))).toHaveLength(1);
  });
});
