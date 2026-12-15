/**
 * M05/B4 (T3): Web Push + PWA contract. Self routes (every role of an active company): 401 without a session,
 * subscribe 201 → 200 (upsert), 400 field paths, test push delivered to the caller's own subscription (push outbox,
 * PUSH_TRANSPORT=memory), another user's or company's endpoint → 404 on DELETE, notification prefs shape + restore.
 * PWA files: manifest valid, /sw.js with Service-Worker-Allowed "/" + no-cache, icons public, never redirected.
 * Uses unique endpoints and Alpha's secretary (prefs restored), never the technician used by the field journeys.
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send } from "../helpers";

const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const AUTH = "tBHItJI5svbpez7KI4CCXg";
const subscription = (endpoint: string) => ({ endpoint, keys: { p256dh: P256DH, auth: AUTH }, expirationTime: null });
const newEndpoint = () => `https://fcm.googleapis.com/fcm/send/api-${randomUUID()}`;

const prefsSchema = z.object({ success: z.literal(true), prefs: z.object({ push: z.boolean(), email: z.boolean(), sms: z.boolean(), phone: z.string().nullable() }).strict() }).strict();
const outboxSchema = z.object({
  success: z.literal(true),
  items: z.array(
    z.object({
      userId: z.string(),
      endpoint: z.string(),
      urgency: z.enum(["high", "normal"]),
      ttl: z.number(),
      payload: z.object({ title: z.string(), body: z.string(), url: z.string(), tag: z.string().nullable(), icon: z.string(), badge: z.string() }),
    }).passthrough()
  ),
});

test.describe("push subscriptions (company-self)", () => {
  test("401 without a session on every push / prefs route", async ({ request }) => {
    for (const [method, url] of [
      ["POST", "/api/push/subscribe"],
      ["DELETE", "/api/push/subscribe"],
      ["POST", "/api/push/test"],
      ["GET", "/api/me/notification-prefs"],
      ["PATCH", "/api/me/notification-prefs"],
    ] as const) {
      expect((await send(request, method, url, {}, { endpoint: newEndpoint() })).status(), `${method} ${url}`).toBe(401);
    }
  });

  test("subscribe 201 then 200, test push reaches only the caller, foreign DELETE 404, own DELETE 200", async ({ request }) => {
    const endpoint = newEndpoint();
    const owner = as(alpha, "secretary");
    try {
      const created = await send(request, "POST", "/api/push/subscribe", owner, subscription(endpoint));
      await expectStatus(created, 201);
      expect(await created.json()).toEqual({ success: true, created: true });
      const updated = await send(request, "POST", "/api/push/subscribe", owner, subscription(endpoint));
      await expectStatus(updated, 200);

      const pushed = await send(request, "POST", "/api/push/test", owner);
      await expectStatus(pushed, 200);
      expect(await pushed.json()).toEqual({ success: true, sent: 1, failed: 0 });
      const outbox = outboxSchema.parse(await (await send(request, "GET", "/api/__test__/push-outbox")).json());
      const mine = outbox.items.filter((item) => item.endpoint === endpoint);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ userId: alpha.users.secretary!.id, ttl: 3600, urgency: "normal" });
      expect(mine[0].payload).toMatchObject({ url: "/field", tag: "push-test", icon: "/icons/icon-192.png", badge: "/icons/badge-72.png" });

      for (const intruder of [as(alpha, "standard_user"), as(alpha, "administrator"), as(beta, "administrator")]) {
        await expectStatus(await send(request, "DELETE", "/api/push/subscribe", intruder, { endpoint }), 404, "__i18n__:serverMessages.subscriptionNotFound");
      }
      await expectStatus(await send(request, "DELETE", "/api/push/subscribe", owner, { endpoint }), 200);
      await expectStatus(await send(request, "DELETE", "/api/push/subscribe", owner, { endpoint }), 404, "__i18n__:serverMessages.subscriptionNotFound");
    } finally {
      await send(request, "DELETE", "/api/push/subscribe", owner, { endpoint });
    }
  });

  test("400 for an endpoint off the allow-list, an http endpoint or invalid keys", async ({ request }) => {
    const owner = as(alpha, "read_only");
    await expectValidationError(await send(request, "POST", "/api/push/subscribe", owner, subscription("https://push.example.com/x")), "endpoint");
    await expectValidationError(await send(request, "POST", "/api/push/subscribe", owner, subscription("http://fcm.googleapis.com/fcm/send/x")), "endpoint");
    await expectValidationError(await send(request, "POST", "/api/push/subscribe", owner, { endpoint: newEndpoint(), keys: { p256dh: "x", auth: AUTH } }), "keys.p256dh");
    await expectValidationError(await send(request, "DELETE", "/api/push/subscribe", owner, {}), "endpoint");
  });

  test("test push without a subscription reports no_subscription", async ({ request }) => {
    const response = await send(request, "POST", "/api/push/test", as(beta, "read_only"));
    await expectStatus(response, 200);
    expect(await response.json()).toEqual({ success: true, sent: 0, failed: 0, reason: "no_subscription" });
  });

  test("every role, including a company without the construction feature, manages its own subscription", async ({ request }) => {
    for (const company of [alpha, beta]) {
      for (const role of ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const) {
        const endpoint = newEndpoint();
        const headers = as(company, role);
        await expectStatus(await send(request, "POST", "/api/push/subscribe", headers, subscription(endpoint)), 201);
        await expectStatus(await send(request, "DELETE", "/api/push/subscribe", headers, { endpoint }), 200);
      }
    }
  });
});

test.describe("notification preferences", () => {
  test("GET shape, PATCH updates own prefs + E.164 phone, 400 on invalid input, restored afterwards", async ({ request }) => {
    const headers = as(alpha, "secretary");
    const before = prefsSchema.parse(await (await send(request, "GET", "/api/me/notification-prefs", headers)).json()).prefs;
    try {
      const patched = await send(request, "PATCH", "/api/me/notification-prefs", headers, { push: !before.push, sms: true, phone: "+352 621 000 111" });
      await expectStatus(patched, 200);
      expect(prefsSchema.parse(await patched.json()).prefs).toEqual({ push: !before.push, email: before.email, sms: true, phone: "+352621000111" });
      const other = prefsSchema.parse(await (await send(request, "GET", "/api/me/notification-prefs", as(alpha, "read_only"))).json()).prefs;
      expect(other.phone).not.toBe("+352621000111");
      await expectValidationError(await send(request, "PATCH", "/api/me/notification-prefs", headers, { phone: "0621 000 111" }), "phone");
      expect((await send(request, "PATCH", "/api/me/notification-prefs", headers, {})).status()).toBe(400);
    } finally {
      const restored = await send(request, "PATCH", "/api/me/notification-prefs", headers, before);
      await expectStatus(restored, 200);
    }
  });
});

test.describe("PWA files", () => {
  test("GET /manifest.webmanifest is public and describes an installable app", async ({ request }) => {
    const response = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("manifest+json");
    const manifest = await response.json();
    expect(manifest).toMatchObject({ name: "ROBY HUB", short_name: "ROBY HUB", display: "standalone", start_url: "/dashboard", scope: "/" });
    const icons = manifest.icons as Array<{ src: string; sizes: string; purpose: string }>;
    for (const size of ["192x192", "512x512"]) {
      expect(icons.some((icon) => icon.sizes === size && icon.purpose === "any")).toBe(true);
      expect(icons.some((icon) => icon.sizes === size && icon.purpose === "maskable")).toBe(true);
    }
    for (const icon of icons) {
      const image = await request.get(icon.src, { maxRedirects: 0 });
      expect(image.status(), icon.src).toBe(200);
      expect(image.headers()["content-type"]).toBe("image/png");
    }
  });

  test("/sw.js is served at the root with Service-Worker-Allowed / and no-cache, for guests and sessions alike", async ({ request }) => {
    for (const headers of [{}, as(alpha, "technician")]) {
      const response = await request.get("/sw.js", { headers, maxRedirects: 0 });
      expect(response.status()).toBe(200);
      expect(response.headers()["service-worker-allowed"]).toBe("/");
      expect(response.headers()["cache-control"]).toContain("no-cache");
      expect(response.headers()["content-type"]).toContain("javascript");
      const source = await response.text();
      expect(source).toContain("SW_VERSION");
      expect(source).toContain('addEventListener("push"');
      expect(source).not.toContain('addEventListener("fetch"');
    }
  });

  test("apple-touch-icon, badge and theme colour are advertised and public", async ({ request }) => {
    for (const path of ["/icons/apple-touch-icon.png", "/icons/badge-72.png"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(200);
    }
    const login = await request.get("/login", { maxRedirects: 0 });
    const html = await login.text();
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain("apple-touch-icon.png");
    expect(html).toContain('name="apple-mobile-web-app-capable"');
  });
});
