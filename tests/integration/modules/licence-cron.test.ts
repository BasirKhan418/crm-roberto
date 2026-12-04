/**
 * M09/B4 (T2): the daily licence pass (lib/cron/licence-pass.ts) with Date frozen ({ toFake: ["Date"] }):
 * - trial end → past_due (day 0) → grace (day 1) → suspended (day 14 = trialEndsAt + graceDays): each step once, history
 *   + audit entries, the administrators notified (bell + email in the outbox) — the suspension notice BEFORE their
 *   accounts are switched off; Company.status suspended, members blocked; reactivation restores them;
 * - running twice the same day changes nothing and sends nothing;
 * - renewal reminder 7 days before renewalDate, once; cancelled licence ending recorded once;
 * - /api/cron/licences: 401 without / with a wrong CRON_SECRET, `asOf` honoured on test servers, POST too;
 *   /api/cron/reminders (the daily Vercel cron) runs the same pass (M09-D10).
 * CRON_SECRET set and restored by this file only.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import Notification from "@/db/models/Notification";
import User from "@/db/models/User";
import { updateSubscription } from "@/db/repository/subscriptions";
import { runLicencePass } from "@/lib/cron/licence-pass";
import { getCompanyEntitlements } from "@/lib/modules/entitlements";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { subscriptionChangeSchema } from "@/validators/admin-commercial.schema";

import { GET as licencesCron, POST as licencesCronPost } from "@/app/api/cron/licences/route";
import { GET as remindersCron } from "@/app/api/cron/reminders/route";

const DAY = 86_400_000;
const T0 = new Date("2026-12-10T05:00:00.000Z"); // trial end (06:00 Luxembourg)
const runAt = (days: number) => new Date(T0.getTime() + days * DAY + 60 * 60 * 1000); // the 07:00 Luxembourg run
const SECRET = "m09-b4-licence-secret";
let previousSecret: string | undefined;

type World = { companyId: string; adminEmail: string; adminId: mongoose.Types.ObjectId; managerId: mongoose.Types.ObjectId };

async function world(subscription: Record<string, unknown>): Promise<World> {
  const owner = new mongoose.Types.ObjectId();
  const company = await makeCompany({ ownerUserId: owner, name: "Licence Test SARL" });
  const admin = await makeUser({ _id: owner, companyId: company._id, role: "administrator", locale: "en" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await CompanySubscription.create({ companyId: company._id, planKey: "business", graceDays: 14, ...subscription });
  return { companyId: String(company._id), adminEmail: String(admin.email), adminId: admin._id as mongoose.Types.ObjectId, managerId: manager._id as mongoose.Types.ObjectId };
}

const sub = async (companyId: string) => (await CompanySubscription.findOne({ companyId }).lean<Record<string, any>>())!; // eslint-disable-line @typescript-eslint/no-explicit-any
const mailsTo = (email: string) => getOutbox().filter((message) => message.to.includes(email));

async function runOn(day: number) {
  vi.setSystemTime(runAt(day));
  return runLicencePass({ now: runAt(day) });
}

beforeAll(async () => {
  previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});
beforeEach(async () => {
  await clearDb();
  await Promise.all([CompanySubscription.init(), Company.init()]);
  await seedModulesAndPlans();
  clearOutbox();
  vi.setSystemTime(T0);
});

describe("trial end → past_due → grace → suspended", () => {
  it("one step per day, each once; notices + emails; a second run the same day changes nothing", async () => {
    const W = await world({ status: "trialing", trialEndsAt: T0 });

    // Day -1: nothing yet.
    expect((await runOn(-1)).totals).toMatchObject({ pastDue: 0, grace: 0, suspended: 0 });
    expect((await sub(W.companyId)).status).toBe("trialing");

    // Day 0: trial ended → past_due.
    const day0 = await runOn(0);
    expect(day0).toMatchObject({ ran: true, totals: { pastDue: 1, grace: 0, suspended: 0, notified: 1, emailed: 1, failed: 0 } });
    expect((await sub(W.companyId)).status).toBe("past_due");
    expect(mailsTo(W.adminEmail).map((mail) => mail.subject)).toEqual(["Your ROBY HUB trial has ended"]);
    expect(mailsTo(W.adminEmail)[0].text).toContain("10/12/2026");
    expect(await Notification.find({ companyId: W.companyId }).select("type userId link").lean()).toEqual([
      expect.objectContaining({ type: "licence_changed", userId: W.adminId, link: "/settings/modules" }),
    ]);
    const entitlementsDay0 = await getCompanyEntitlements(W.companyId);
    expect(entitlementsDay0).toMatchObject({ status: "past_due", readOnlyWarning: true, expired: false });
    expect(entitlementsDay0?.featureFlags.construction).toBe(true);

    // Same day again: nothing changes, nothing is sent.
    const again = await runOn(0);
    expect(again.totals).toMatchObject({ pastDue: 0, grace: 0, suspended: 0, notified: 0, emailed: 0 });
    expect(mailsTo(W.adminEmail)).toHaveLength(1);

    // Day 1: grace.
    expect((await runOn(1)).totals).toMatchObject({ grace: 1, notified: 1, emailed: 1 });
    expect((await sub(W.companyId)).status).toBe("grace");
    expect((await runOn(1)).totals).toMatchObject({ grace: 0, emailed: 0 });
    expect((await runOn(13)).totals).toMatchObject({ suspended: 0, emailed: 0 });

    // Day 14 (= trialEndsAt + graceDays): suspended; the administrators are told before their accounts stop.
    const day14 = await runOn(14);
    expect(day14.totals).toMatchObject({ suspended: 1, notified: 1, emailed: 1 });
    const stored = await sub(W.companyId);
    expect(stored.status).toBe("suspended");
    expect(stored.suspendedAt).toEqual(runAt(14));
    expect(stored.history.map((entry: { action: string; from: string; to: string; by: unknown }) => [entry.action, entry.from, entry.to, entry.by])).toEqual([
      ["cron:trial_ended", "trialing", "past_due", null],
      ["cron:period_ended", "past_due", "grace", null],
      ["cron:grace_ended", "grace", "suspended", null],
    ]);
    expect(stored.suspendedUserIds.map(String).sort()).toEqual([String(W.adminId), String(W.managerId)].sort());
    expect(mailsTo(W.adminEmail).map((mail) => mail.subject)).toEqual(["Your ROBY HUB trial has ended", "Your ROBY HUB licence is in its grace period", "Your ROBY HUB account is suspended"]);
    expect(await Company.findOne({ _id: W.companyId }).select("status").lean()).toMatchObject({ status: "suspended" });
    expect(await User.countDocuments({ companyId: W.companyId, account_status: "active" })).toBe(0);
    expect((await getCompanyEntitlements(W.companyId))?.suspended).toBe(true);
    expect(await AuditLog.countDocuments({ entityType: "subscription", entityId: W.companyId, source: "system" })).toBe(3);
    expect(await Notification.countDocuments({ companyId: W.companyId, type: "licence_changed" })).toBe(3);

    // Day 14 again, day 30: nothing more.
    expect((await runOn(14)).totals).toMatchObject({ suspended: 0, emailed: 0, notified: 0 });
    expect((await runOn(30)).totals).toMatchObject({ suspended: 0, emailed: 0, notified: 0 });
    expect(mailsTo(W.adminEmail)).toHaveLength(3);

    // The Super Admin reactivates: company active, both members back.
    await updateSubscription(W.companyId, subscriptionChangeSchema.parse({ status: "active" }), { adminId: new mongoose.Types.ObjectId().toString(), now: runAt(31) });
    expect(await Company.findOne({ _id: W.companyId }).select("status").lean()).toMatchObject({ status: "active" });
    expect(await User.countDocuments({ companyId: W.companyId, account_status: "active" })).toBe(2);
  });

  it("a pass that did not run for a month catches up in one run, in order, and notices each step", async () => {
    const W = await world({ status: "trialing", trialEndsAt: T0 });
    const late = await runOn(40);
    expect(late.totals).toMatchObject({ pastDue: 1, grace: 1, suspended: 1, emailed: 3 });
    expect((await sub(W.companyId)).history.map((entry: { to: string }) => entry.to)).toEqual(["past_due", "grace", "suspended"]);
  });

  it("past_due on an active period: grace the day after currentPeriodEnd, suspended after graceDays", async () => {
    const W = await world({ status: "past_due", currentPeriodEnd: T0, graceDays: 3 });
    expect((await runOn(0)).totals).toMatchObject({ grace: 0 });
    expect((await runOn(1)).totals).toMatchObject({ grace: 1 });
    expect((await runOn(2)).totals).toMatchObject({ suspended: 0 });
    expect((await runOn(3)).totals).toMatchObject({ suspended: 1 });
    expect((await sub(W.companyId)).status).toBe("suspended");
  });

  it("licences without the dates a rule needs, active or already suspended licences never move", async () => {
    const a = await world({ status: "past_due" });
    const b = await world({ status: "active", currentPeriodEnd: T0 });
    const c = await world({ status: "trialing", trialEndsAt: null });
    expect((await runOn(60)).totals).toMatchObject({ pastDue: 0, grace: 0, suspended: 0, emailed: 0 });
    for (const W of [a, b, c]) expect((await sub(W.companyId)).history).toEqual([]);
  });
});

describe("renewal reminder and cancelled licences", () => {
  it("renewal reminder 7 days before renewalDate, once (manual active licences only)", async () => {
    const renewalDate = new Date(runAt(10).getTime());
    const W = await world({ status: "active", renewalDate });
    const stripe = await world({ status: "active", renewalDate, source: "stripe" });
    expect((await runOn(2)).totals).toMatchObject({ renewalReminders: 0 });
    expect((await runOn(3)).totals).toMatchObject({ renewalReminders: 1, emailed: 1 });
    expect((await runOn(3)).totals).toMatchObject({ renewalReminders: 0, emailed: 0 });
    expect((await runOn(9)).totals).toMatchObject({ renewalReminders: 0 });
    expect(mailsTo(W.adminEmail).map((mail) => mail.subject)).toEqual(["Your ROBY HUB licence renews soon"]);
    expect(mailsTo(stripe.adminEmail)).toEqual([]);
    expect(await Notification.countDocuments({ companyId: W.companyId, type: "licence_renewal_reminder" })).toBe(1);
    expect((await sub(W.companyId)).lastRenewalReminderFor).toEqual(renewalDate);
  });

  it("a cancelled licence ending is recorded and announced once (core modules only from then on)", async () => {
    const W = await world({ status: "cancelled", cancelAt: runAt(2), cancelledAt: T0 });
    expect((await runOn(1)).totals).toMatchObject({ expired: 0 });
    expect((await getCompanyEntitlements(W.companyId))?.cancelledInGrace).toBe(true);
    expect((await runOn(2)).totals).toMatchObject({ expired: 1, emailed: 1 });
    expect((await runOn(2)).totals).toMatchObject({ expired: 0, emailed: 0 });
    expect((await runOn(5)).totals).toMatchObject({ expired: 0 });
    const stored = await sub(W.companyId);
    expect(stored.status).toBe("cancelled");
    expect(stored.cancelExpiredFor).toEqual(runAt(2));
    expect(stored.history.map((entry: { action: string }) => entry.action)).toEqual(["cron:expired"]);
    const entitlements = await getCompanyEntitlements(W.companyId);
    expect(entitlements).toMatchObject({ expired: true });
    expect(entitlements?.featureFlags.construction).toBe(false);
    expect(entitlements?.modules.clients.entitled).toBe(true);
    expect(mailsTo(W.adminEmail).map((mail) => mail.subject)).toEqual(["Your ROBY HUB licence has ended"]);
  });

  it("a deleted company is skipped", async () => {
    const W = await world({ status: "trialing", trialEndsAt: T0 });
    await Company.updateOne({ _id: W.companyId }, { $set: { deletedAt: T0 } });
    expect((await runOn(0)).totals).toMatchObject({ subscriptions: 1, pastDue: 0, emailed: 0 });
    expect((await sub(W.companyId)).status).toBe("trialing");
  });
});

describe("cron routes", () => {
  const cron = (path: string, headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }) => new NextRequest(new URL(path, "http://localhost"), { method: "GET", headers });

  it("/api/cron/licences: 401 without or with a wrong secret (nothing moves); asOf on test servers; POST too", async () => {
    const W = await world({ status: "trialing", trialEndsAt: T0 });
    vi.setSystemTime(runAt(-2));
    expect((await licencesCron(cron("/api/cron/licences", {}))).status).toBe(401);
    expect((await licencesCron(cron(`/api/cron/licences?asOf=${runAt(0).toISOString()}`, { authorization: "Bearer wrong" }))).status).toBe(401);
    expect((await licencesCronPost(cron("/api/cron/licences", { "x-cron-secret": "wrong" }))).status).toBe(401);
    expect((await sub(W.companyId)).status).toBe("trialing");

    const early = await licencesCron(cron("/api/cron/licences"));
    expect(await early.json()).toMatchObject({ success: true, ran: true, totals: { pastDue: 0 } });
    const asOf = await licencesCronPost(cron(`/api/cron/licences?asOf=${runAt(0).toISOString()}`, { "x-cron-secret": SECRET }));
    expect(asOf.status).toBe(200);
    expect(await asOf.json()).toMatchObject({ success: true, totals: { pastDue: 1 } });
    expect((await sub(W.companyId)).status).toBe("past_due");
  });

  it("/api/cron/reminders runs the licence pass too (twice: once)", async () => {
    const W = await world({ status: "trialing", trialEndsAt: T0 });
    vi.setSystemTime(runAt(0));
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const first = await remindersCron(cron("/api/cron/reminders"));
      expect(first.status).toBe(200);
      expect((await first.json()).totals.licences).toMatchObject({ pastDue: 1, emailed: 1 });
      const second = await remindersCron(cron("/api/cron/reminders"));
      expect((await second.json()).totals.licences).toMatchObject({ pastDue: 0, emailed: 0 });
    } finally {
      info.mockRestore();
    }
    expect((await sub(W.companyId)).status).toBe("past_due");
  });
});
