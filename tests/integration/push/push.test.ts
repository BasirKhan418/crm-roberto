/**
 * M05/B4 (T2): Web Push through the real route handlers (session mocked) and the delivery library:
 * subscribe upsert / endpoint takeover / own-only delete, notification preferences, the test push (memory transport,
 * locale, rate limit), the notifyUsers push channel (push flag, prefs.push), and the web-push transport (mocked):
 * TTL/urgency/VAPID options, 404/410 disable, failure counting up to 5, success reset, not configured.
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import PushSubscription from "@/db/models/PushSubscription";
import User from "@/db/models/User";
import { notifyUsers } from "@/lib/notifications/notify";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { clearPushOutbox, getPushOutbox } from "@/lib/testing/push-outbox";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const webPush = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock("web-push", () => ({ default: webPush, ...webPush }));

import { DELETE as unsubscribe, POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as testPush } from "@/app/api/push/test/route";
import { GET as getPrefs, PATCH as patchPrefs } from "@/app/api/me/notification-prefs/route";
import { sendPushToUser, sendPushToUsers } from "@/lib/push/send";

const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const AUTH = "tBHItJI5svbpez7KI4CCXg";
const endpointOf = (suffix: string) => `https://fcm.googleapis.com/fcm/send/${suffix}`;
const body = (suffix: string) => ({ endpoint: endpointOf(suffix), keys: { p256dh: P256DH, auth: AUTH }, expirationTime: null });

let A: Tenant;
let B: Tenant;
let colleague: SessionUser;

async function sessionFor(tenant: Tenant, role: string, locale: "en" | "fr" = "en"): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never, locale });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function subscribeAs(user: SessionUser, suffix: string) {
  session.user = user;
  return subscribe(request("/api/push/subscribe", "POST", body(suffix)));
}

const PUSH_ENV_KEYS = ["PUSH_TRANSPORT", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
const ORIGINAL_PUSH_ENV = Object.fromEntries(PUSH_ENV_KEYS.map((key) => [key, process.env[key]]));

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearPushOutbox();
  resetMemoryRateLimits();
  webPush.sendNotification.mockReset();
  A = await seedTenant("Alpha Push");
  B = await seedTenant("Beta Push");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  colleague = await sessionFor(A, "standard_user", "fr");
  session.user = A.technician;
});
afterEach(() => {
  for (const key of PUSH_ENV_KEYS) {
    if (ORIGINAL_PUSH_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_PUSH_ENV[key];
  }
});

describe("POST/DELETE /api/push/subscribe", () => {
  it("401 without a session", async () => {
    session.user = null;
    expect((await subscribe(request("/api/push/subscribe", "POST", body("x")))).status).toBe(401);
    expect((await unsubscribe(request("/api/push/subscribe", "DELETE", { endpoint: endpointOf("x") }))).status).toBe(401);
  });

  it("creates (201) then updates (200) the caller's subscription; owner fields come from the session", async () => {
    session.user = A.technician;
    const forged = { ...body("dev-1"), userId: B.admin.id, companyId: String(B.companyId), failureCount: 9 };
    const first = await subscribe(request("/api/push/subscribe", "POST", forged));
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ success: true, created: true });
    await PushSubscription.updateOne({ endpoint: endpointOf("dev-1") }, { $set: { failureCount: 3, disabledAt: new Date() } });

    const again = await subscribe(request("/api/push/subscribe", "POST", { ...body("dev-1"), keys: { p256dh: P256DH, auth: "bBHItJI5svbpez7KI4CCXg" } }));
    expect(again.status).toBe(200);
    const rows = await PushSubscription.find({ endpoint: endpointOf("dev-1") }).lean<Array<Record<string, unknown>>>();
    expect(rows).toHaveLength(1);
    expect(String(rows[0].companyId)).toBe(String(A.companyId));
    expect(String(rows[0].userId)).toBe(A.technician.id);
    expect(rows[0]).toMatchObject({ failureCount: 0, disabledAt: null, keys: { p256dh: P256DH, auth: "bBHItJI5svbpez7KI4CCXg" } });
  });

  it.each([
    ["an endpoint off the allow-list", { ...body("x"), endpoint: "https://push.example.com/x" }, "endpoint"],
    ["an http endpoint", { ...body("x"), endpoint: "http://fcm.googleapis.com/fcm/send/x" }, "endpoint"],
    ["invalid keys", { ...body("x"), keys: { p256dh: "short", auth: AUTH } }, "keys.p256dh"],
  ])("400 for %s", async (_label, payload, field) => {
    const response = await subscribe(request("/api/push/subscribe", "POST", payload));
    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.errors.map((error: { field: string }) => error.field)).toContain(field);
    expect(await PushSubscription.countDocuments()).toBe(0);
  });

  it("a browser that logs in with another account takes the endpoint along (previous owner's record removed, even across companies)", async () => {
    expect((await subscribeAs(B.admin, "shared")).status).toBe(201);
    expect((await subscribeAs(colleague, "shared")).status).toBe(201);
    const rows = await PushSubscription.find({ endpoint: endpointOf("shared") }).lean<Array<{ userId: unknown; companyId: unknown }>>();
    expect(rows).toHaveLength(1);
    expect(String(rows[0].userId)).toBe(colleague.id);
    expect(String(rows[0].companyId)).toBe(String(A.companyId));
  });

  it("concurrent subscribes of the same endpoint leave exactly one record", async () => {
    session.user = A.technician;
    const responses = await Promise.all(Array.from({ length: 5 }, () => subscribe(request("/api/push/subscribe", "POST", body("race")))));
    expect(responses.every((response) => response.status < 300)).toBe(true);
    expect(await PushSubscription.countDocuments({ endpoint: endpointOf("race") })).toBe(1);
  });

  it("DELETE removes only the caller's own subscription; someone else's endpoint → 404 and kept", async () => {
    await subscribeAs(A.technician, "mine");
    session.user = colleague;
    const foreign = await unsubscribe(request("/api/push/subscribe", "DELETE", { endpoint: endpointOf("mine") }));
    expect(foreign.status).toBe(404);
    session.user = B.admin;
    expect((await unsubscribe(request("/api/push/subscribe", "DELETE", { endpoint: endpointOf("mine") }))).status).toBe(404);
    expect(await PushSubscription.countDocuments({ endpoint: endpointOf("mine") })).toBe(1);

    session.user = A.technician;
    const own = await unsubscribe(request("/api/push/subscribe", "DELETE", { endpoint: endpointOf("mine") }));
    expect(own.status).toBe(200);
    expect(await PushSubscription.countDocuments({ endpoint: endpointOf("mine") })).toBe(0);
    expect((await unsubscribe(request("/api/push/subscribe", "DELETE", { endpoint: endpointOf("mine") }))).status).toBe(404);
    expect((await unsubscribe(request("/api/push/subscribe", "DELETE", {}))).status).toBe(400);
  });

  it("subscriptions of a user are found through the {companyId, userId} index", async () => {
    await subscribeAs(A.technician, "idx");
    const { indexes } = await expectIndexUsed(PushSubscription, {
      companyId: A.companyId,
      userId: { $in: [new mongoose.Types.ObjectId(A.technician.id)] },
      disabledAt: null,
    });
    expect(indexes).toContain("companyId_1_userId_1");
  });
});

describe("GET/PATCH /api/me/notification-prefs", () => {
  it("returns the defaults (push, email on; sms off; no phone)", async () => {
    const response = await getPrefs();
    expect(response.status).toBe(200);
    expect((await response.json()).prefs).toEqual({ push: true, email: true, sms: false, phone: null });
  });

  it("updates only the caller's own record, normalises the phone and ignores forged fields", async () => {
    const response = await patchPrefs(request("/api/me/notification-prefs", "PATCH", { push: false, sms: true, phone: "+352 621 123 456", role: "administrator", userId: colleague.id }));
    expect(response.status).toBe(200);
    expect((await response.json()).prefs).toEqual({ push: false, email: true, sms: true, phone: "+352621123456" });
    const mine = await User.findOne({ _id: A.technician.id }).lean<Record<string, unknown>>();
    expect(mine).toMatchObject({ role: "technician", phone: "+352621123456", notificationPrefs: { push: false, email: true, sms: true } });
    const theirs = await User.findOne({ _id: colleague.id }).lean<Record<string, unknown>>();
    expect(theirs).toMatchObject({ phone: null, notificationPrefs: { push: true, email: true, sms: false } });

    const cleared = await patchPrefs(request("/api/me/notification-prefs", "PATCH", { phone: "" }));
    expect((await cleared.json()).prefs.phone).toBeNull();
  });

  it.each([[{}], [{ phone: "0621 123 456" }], [{ push: "no" }]])("400 for %j", async (payload) => {
    expect((await patchPrefs(request("/api/me/notification-prefs", "PATCH", payload))).status).toBe(400);
  });

  it("401 without a session", async () => {
    session.user = null;
    expect((await getPrefs()).status).toBe(401);
    expect((await patchPrefs(request("/api/me/notification-prefs", "PATCH", { push: true }))).status).toBe(401);
  });
});

describe("POST /api/push/test", () => {
  it("sends the test notification to every active subscription of the caller, in their language", async () => {
    await subscribeAs(colleague, "phone");
    await subscribeAs(colleague, "laptop");
    await subscribeAs(A.technician, "other-user");
    await PushSubscription.updateOne({ endpoint: endpointOf("laptop") }, { $set: { disabledAt: new Date() } });
    session.user = colleague;
    const response = await testPush();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, sent: 1, failed: 0 });
    const outbox = getPushOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ userId: colleague.id, endpoint: endpointOf("phone"), ttl: 3600, urgency: "normal" });
    expect(outbox[0].payload).toMatchObject({ title: "Notification de test", url: "/field", tag: "push-test", icon: "/icons/icon-192.png" });
  });

  it("reports no_subscription and push_disabled without sending", async () => {
    expect(await (await testPush()).json()).toEqual({ success: true, sent: 0, failed: 0, reason: "no_subscription" });
    await subscribeAs(A.technician, "t");
    await User.updateOne({ _id: A.technician.id }, { $set: { "notificationPrefs.push": false } });
    expect(await (await testPush()).json()).toEqual({ success: true, sent: 0, failed: 0, reason: "push_disabled" });
    expect(getPushOutbox()).toHaveLength(0);
  });

  it("reports not_configured when there is no transport (no VAPID keys)", async () => {
    process.env.PUSH_TRANSPORT = "";
    delete process.env.VAPID_PRIVATE_KEY;
    await subscribeAs(A.technician, "t");
    expect(await (await testPush()).json()).toEqual({ success: true, sent: 0, failed: 0, reason: "not_configured" });
    expect(webPush.sendNotification).not.toHaveBeenCalled();
  });

  it("is rate limited to 10 per 10 minutes per user (429 + Retry-After)", async () => {
    for (let i = 0; i < 10; i += 1) expect((await testPush()).status).toBe(200);
    const limited = await testPush();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    session.user = colleague;
    expect((await testPush()).status).toBe(200);
  });
});

describe("notifyUsers push channel", () => {
  const notify = (push: boolean, userIds: string[]) =>
    notifyUsers({
      companyId: A.companyId,
      userIds,
      type: "assignment_created",
      entityType: "assignment",
      entityId: new mongoose.Types.ObjectId(),
      entityName: "PRJ-1",
      link: "/field",
      title: (locale) => (locale === "fr" ? "Affecté" : "Assigned"),
      message: (locale) => (locale === "fr" ? "Chantier A" : "Site A"),
      push,
    });

  it("pushes to subscribed recipients in their language when push is requested", async () => {
    await subscribeAs(A.technician, "tech");
    await subscribeAs(colleague, "colleague");
    await notify(true, [A.technician.id, colleague.id]);
    const outbox = getPushOutbox();
    expect(outbox.map((item) => `${item.userId}:${item.payload.title}:${item.payload.body}`).sort()).toEqual(
      [`${A.technician.id}:Assigned:Site A`, `${colleague.id}:Affecté:Chantier A`].sort()
    );
    expect(outbox.every((item) => item.payload.url === "/field" && item.payload.tag?.startsWith("assignment_created:"))).toBe(true);
  });

  it("does not push when the notification is in-app only, or to recipients who turned push off", async () => {
    await subscribeAs(A.technician, "tech");
    await subscribeAs(colleague, "colleague");
    await notify(false, [A.technician.id, colleague.id]);
    expect(getPushOutbox()).toHaveLength(0);
    await User.updateOne({ _id: colleague.id }, { $set: { "notificationPrefs.push": false } });
    const result = await notify(true, [A.technician.id, colleague.id]);
    expect(result.notified).toBe(2);
    expect(getPushOutbox().map((item) => item.userId)).toEqual([A.technician.id]);
  });

  it("never pushes to another company's user", async () => {
    await subscribeAs(B.admin, "beta");
    await notify(true, [B.admin.id]);
    expect(getPushOutbox()).toHaveLength(0);
    const direct = await sendPushToUsers({ companyId: A.companyId, userIds: [B.admin.id], message: { title: "x", body: "y", url: "/field" } });
    expect(direct.sent).toBe(0);
  });
});

describe("web-push transport (mocked)", () => {
  beforeEach(() => {
    process.env.PUSH_TRANSPORT = "";
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "test-public";
    process.env.VAPID_PRIVATE_KEY = "test-private";
    process.env.VAPID_SUBJECT = "mailto:push@roby.test";
  });

  const send = (urgency?: "high" | "normal") =>
    sendPushToUser({ companyId: A.companyId, userId: A.technician.id, payload: { title: "Reminder", body: "Start at 07:30", url: "/field", tag: "r1" }, urgency });

  it("sends with TTL 3600, the urgency, VAPID details and the JSON payload; success records lastSuccessAt and resets failures", async () => {
    await subscribeAs(A.technician, "w1");
    await PushSubscription.updateOne({ endpoint: endpointOf("w1") }, { $set: { failureCount: 2 } });
    webPush.sendNotification.mockResolvedValue({ statusCode: 201 });
    expect(await send("high")).toMatchObject({ sent: 1, failed: 0 });
    const [subscription, payload, options] = webPush.sendNotification.mock.calls[0];
    expect(subscription).toEqual({ endpoint: endpointOf("w1"), keys: { p256dh: P256DH, auth: AUTH } });
    expect(JSON.parse(payload)).toMatchObject({ title: "Reminder", body: "Start at 07:30", url: "/field", tag: "r1" });
    expect(options).toMatchObject({ TTL: 3600, urgency: "high", vapidDetails: { subject: "mailto:push@roby.test", publicKey: "test-public", privateKey: "test-private" } });
    const row = await PushSubscription.findOne({ endpoint: endpointOf("w1") }).lean<Record<string, unknown>>();
    expect(row?.failureCount).toBe(0);
    expect(row?.lastSuccessAt).toBeInstanceOf(Date);
  });

  it.each([404, 410])("a %i from the push service disables the subscription at once", async (statusCode) => {
    await subscribeAs(A.technician, "gone");
    webPush.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode }));
    expect(await send()).toMatchObject({ sent: 0, failed: 1 });
    const row = await PushSubscription.findOne({ endpoint: endpointOf("gone") }).lean<Record<string, unknown>>();
    expect(row?.disabledAt).toBeInstanceOf(Date);
    webPush.sendNotification.mockClear();
    expect(await send()).toMatchObject({ sent: 0, noSubscription: 1 });
    expect(webPush.sendNotification).not.toHaveBeenCalled();
  });

  it("other errors increment failureCount and disable the subscription at the 5th consecutive failure", async () => {
    await subscribeAs(A.technician, "flaky");
    webPush.sendNotification.mockRejectedValue(Object.assign(new Error("server"), { statusCode: 500 }));
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await send();
      const row = await PushSubscription.findOne({ endpoint: endpointOf("flaky") }).lean<Record<string, unknown>>();
      expect(row).toMatchObject({ failureCount: attempt, disabledAt: null });
    }
    await send();
    const disabled = await PushSubscription.findOne({ endpoint: endpointOf("flaky") }).lean<Record<string, unknown>>();
    expect(disabled?.failureCount).toBe(5);
    expect(disabled?.disabledAt).toBeInstanceOf(Date);
  });

  it("a network error without status counts as a failure and never throws", async () => {
    await subscribeAs(A.technician, "net");
    webPush.sendNotification.mockRejectedValue(new Error("ECONNRESET"));
    await expect(send()).resolves.toMatchObject({ failed: 1 });
    expect((await PushSubscription.findOne({ endpoint: endpointOf("net") }).lean<Record<string, unknown>>())?.failureCount).toBe(1);
  });

  it("does nothing when VAPID keys are missing", async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    await subscribeAs(A.technician, "nokeys");
    expect(await send()).toMatchObject({ sent: 0, notConfigured: true });
    expect(webPush.sendNotification).not.toHaveBeenCalled();
  });

  it("fans out 500 recipients with bounded concurrency", async () => {
    const users = await User.insertMany(
      Array.from({ length: 500 }, (_, index) => ({ name: `Worker ${index}`, email: `worker-${index}@fanout.test`, password: "Password-123!", role: "technician", companyId: A.companyId }))
    );
    await PushSubscription.insertMany(
      users.map((user, index) => ({ companyId: A.companyId, userId: user._id, endpoint: endpointOf(`fan-${index}`), keys: { p256dh: P256DH, auth: AUTH } }))
    );
    let inFlight = 0;
    let peak = 0;
    webPush.sendNotification.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return { statusCode: 201 };
    });
    const started = Date.now();
    const result = await sendPushToUsers({ companyId: A.companyId, userIds: users.map((user) => user._id), message: { title: "t", body: "b", url: "/field" } });
    expect(result).toMatchObject({ sent: 500, failed: 0 });
    expect(peak).toBeLessThanOrEqual(25);
    expect(Date.now() - started).toBeLessThan(30_000);
  });
});
