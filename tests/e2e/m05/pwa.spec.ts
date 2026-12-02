/**
 * M05/T5 PWA (Chromium projects; WebKit is skipped: Playwright's WebKit cannot grant the notifications permission
 * and iOS Safari only offers web push to an installed home-screen app, so the card shows install instructions there).
 *  - GET /manifest.webmanifest: name, icons 192 + 512 (any + maskable), display standalone, start_url;
 *  - /sw.js: 200, Service-Worker-Allowed "/", never redirected, also without a session;
 *  - the page registers /sw.js itself (the test server never auto-registers, M05-D35) and the worker activates;
 *  - "Enable notifications" on /field with PushManager stubbed (a real FCM subscription is impossible headless): the
 *    stub's allow-listed endpoint is POSTed → card "on" → POST /api/push/test reaches it (push outbox);
 *  - dispatcher: an assignment of that user starting in ~61 minutes → GET /api/cron/construction-reminders (CRON_SECRET)
 *    delivers the 60-minute start reminder as a push to the same endpoint.
 * Own data only: Alpha's secretary (default prefs push on, read and never changed), a unique endpoint (deleted
 * afterwards), a planned project of client 1 with the assignment (removed afterwards). The outboxes are never cleared.
 */
import { randomUUID } from "crypto";

import type { APIRequestContext } from "@playwright/test";

import { TEST_BASE_URL, TEST_CRON_SECRET } from "../../setup/test-env";
import { authFile, expect, seedIds, test } from "../fixtures";
import { createPlannedProject, luxembourgDayAndTime, removeProject } from "./helpers";

const alpha = seedIds().companies.alpha;
const SECRETARY = alpha.users.secretary!;

// Accepted key shapes (tests/api/push/push-api.spec.ts): a P-256 public key and a 16-byte auth secret, base64url.
const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const AUTH = "tBHItJI5svbpez7KI4CCXg";

type OutboxItem = { userId: string; endpoint: string; payload: { title: string; body: string; url: string; tag: string | null } };

async function pushOutbox(request: APIRequestContext): Promise<OutboxItem[]> {
  const response = await request.get("/api/__test__/push-outbox");
  expect(response.status()).toBe(200);
  return ((await response.json()) as { items: OutboxItem[] }).items;
}

test.describe("PWA files (no session)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("manifest is valid and /sw.js is served at the root without a redirect", async ({ request }) => {
    const manifestResponse = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as { name: string; display: string; start_url: string; scope: string; icons: Array<{ src: string; sizes: string; purpose: string }> };
    expect(manifest).toMatchObject({ name: "ROBY HUB", display: "standalone", start_url: "/dashboard", scope: "/" });
    for (const size of ["192x192", "512x512"]) {
      for (const purpose of ["any", "maskable"]) {
        expect(manifest.icons.some((icon) => icon.sizes === size && icon.purpose === purpose), `${size} ${purpose}`).toBe(true);
      }
    }
    for (const icon of manifest.icons) expect((await request.get(icon.src, { maxRedirects: 0 })).status(), icon.src).toBe(200);

    const worker = await request.get("/sw.js", { maxRedirects: 0 });
    expect(worker.status()).toBe(200);
    expect(worker.headers()["service-worker-allowed"]).toBe("/");
    expect(worker.headers()["content-type"]).toContain("javascript");
  });
});

test.describe("service worker and push (secretary)", () => {
  test.use({ storageState: authFile("alpha", "secretary") });

  test.beforeEach(async ({ browserName }) => {
    test.skip(browserName === "webkit", "WebKit: no notifications permission grant in Playwright; iOS needs an installed app for web push");
  });

  test("the page registers /sw.js and the worker becomes active", async ({ page }) => {
    await page.goto("/field");
    await expect(page.getByTestId("field-workspace")).toBeVisible();
    expect(await page.evaluate(() => navigator.serviceWorker.getRegistration("/").then((registration) => registration ?? null))).toBeNull();
    const registered = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const worker = registration.active!;
      if (worker.state !== "activated") await new Promise((resolve) => worker.addEventListener("statechange", () => worker.state === "activated" && resolve(null)));
      return { scope: registration.scope, script: worker.scriptURL, state: worker.state };
    });
    expect(registered).toEqual({ scope: `${TEST_BASE_URL}/`, script: `${TEST_BASE_URL}/sw.js`, state: "activated" });
  });

  test("enable notifications → subscription saved → test push and the 60-minute start reminder reach it", async ({ page, context, playwright }) => {
    test.setTimeout(180_000);
    const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${randomUUID()}`;
    const prefs = (await (await page.request.get("/api/me/notification-prefs")).json()) as { prefs: { push: boolean } };
    expect(prefs.prefs.push, "the secretary accepts push (seed default)").toBe(true);

    await context.grantPermissions(["notifications"], { origin: TEST_BASE_URL });
    await page.addInitScript(
      ({ endpoint: subscriptionEndpoint, p256dh, auth }) => {
        // chrome-headless-shell keeps Notification.permission at "denied" even after grantPermissions (measured:
        // Notification.permission "denied" while navigator.permissions.query reports "granted"); mirror the grant.
        Object.defineProperty(Notification, "permission", { configurable: true, get: () => "granted" });
        Notification.requestPermission = async () => "granted";
        let current: PushSubscription | null = null;
        PushManager.prototype.getSubscription = async () => current;
        PushManager.prototype.subscribe = async (options?: PushSubscriptionOptionsInit) => {
          const json = { endpoint: subscriptionEndpoint, expirationTime: null, keys: { p256dh, auth } };
          current = { ...json, options, toJSON: () => json, unsubscribe: async () => true, getKey: () => null } as unknown as PushSubscription;
          return current;
        };
      },
      { endpoint, p256dh: P256DH, auth: AUTH }
    );

    const admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    let projectId: string | null = null;
    try {
      await page.goto("/field");
      const card = page.getByTestId("push-card");
      await expect(card).toHaveAttribute("data-state", "idle");
      const subscribed = page.waitForResponse((response) => response.url().endsWith("/api/push/subscribe") && response.request().method() === "POST");
      await card.getByTestId("push-enable").click();
      const response = await subscribed;
      expect(response.status(), await response.text()).toBe(201);
      expect(JSON.parse(response.request().postData() ?? "{}")).toEqual({ endpoint, expirationTime: null, keys: { p256dh: P256DH, auth: AUTH } });
      await expect(card).toHaveAttribute("data-state", "on");
      expect(await page.evaluate(() => navigator.serviceWorker.getRegistration("/").then((registration) => registration?.active?.scriptURL ?? null))).toBe(`${TEST_BASE_URL}/sw.js`);

      // Test push: delivered to this endpoint only.
      const pushed = await page.request.post("/api/push/test");
      expect(pushed.status()).toBe(200);
      const result = (await pushed.json()) as { sent: number; failed: number };
      expect(result.sent).toBeGreaterThanOrEqual(1);
      const testPushes = (await pushOutbox(page.request)).filter((item) => item.endpoint === endpoint);
      expect(testPushes).toHaveLength(1);
      expect(testPushes[0]).toMatchObject({ userId: SECRETARY.id, payload: { tag: "push-test", url: "/field" } });

      // Dispatcher: a start in ~61 min (whole minute), so the 60-minute reminder is due within ~80 s of real time and
      // the cron run with asOf = start − 60 min (test-only clock, M05-D39) only delivers what is due in that short
      // window (never hours of the shared seed's reminders). Polled, so it also holds where asOf is not honoured.
      const start = new Date(Math.ceil((Date.now() + 60 * 60_000 + 20_000) / 60_000) * 60_000);
      const { day, time } = luxembourgDayAndTime(start);
      const today = luxembourgDayAndTime(new Date()).day;
      projectId = await createPlannedProject(admin, { name: `T5 push ${randomUUID().slice(0, 8)}`, clientId: alpha.clients[0], startDate: today, endDate: day });
      const assigned = await admin.post(`/api/projects/${projectId}/assignments`, { data: { userId: SECRETARY.id, role: "worker", startDate: day, endDate: day, startTime: time } });
      expect(assigned.status(), await assigned.text()).toBe(201);
      const assignmentId = ((await assigned.json()) as { item: { _id: string } }).item._id;
      // notifyUsers tags a push "<type>:<entityId>" (lib/push/channel.ts).
      const tag = `assignment_reminder:${assignmentId}`;
      const asOf = new Date(start.getTime() - 60 * 60_000).toISOString();

      await expect
        .poll(
          async () => {
            const cron = await page.request.get(`/api/cron/construction-reminders?asOf=${encodeURIComponent(asOf)}`, { headers: { authorization: `Bearer ${TEST_CRON_SECRET}` } });
            expect(cron.status()).toBe(200);
            return (await pushOutbox(page.request)).filter((item) => item.endpoint === endpoint && item.payload.tag === tag).length;
          },
          { timeout: 150_000, intervals: [5_000] }
        )
        .toBe(1);
      const reminder = (await pushOutbox(page.request)).find((item) => item.endpoint === endpoint && item.payload.tag === tag)!;
      expect(reminder).toMatchObject({ userId: SECRETARY.id, payload: { url: "/field" } });
      expect(reminder.payload.title).toContain(time);
    } finally {
      try {
        if (projectId) await removeProject(admin, projectId);
      } finally {
        await admin.dispose();
        const removed = await page.request.delete("/api/push/subscribe", { data: { endpoint } });
        expect([200, 404]).toContain(removed.status());
      }
    }
  });
});
