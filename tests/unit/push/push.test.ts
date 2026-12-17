/**
 * M05/B4 (T1): Web Push pure helpers: push-service allow-list, subscription keys, payload building (clipping, same-origin
 * click URL), bounded concurrency, validators, manifest and PWA public paths.
 */
import { describe, expect, it } from "vitest";

import manifest from "@/app/manifest";
import {
  buildPushPayload,
  isAllowedPushEndpoint,
  isPushKey,
  mapWithConcurrency,
  PUSH_BODY_MAX,
  PUSH_TITLE_MAX,
  safePushUrl,
} from "@/lib/push/constants";
import { isPwaPublicPath } from "@/lib/route-access";
import { notificationPrefsSchema, pushSubscribeSchema, pushUnsubscribeSchema } from "@/validators/push.schema";

const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const AUTH = "tBHItJI5svbpez7KI4CCXg";

describe("isAllowedPushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB",
    "https://db5p.notify.windows.com/w/?token=x",
    "https://web.push.apple.com/QGx1",
    "https://FCM.googleapis.com/fcm/send/upper",
    "https://fcm.googleapis.com:443/fcm/send/explicit-port",
  ])("accepts %s", (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ["http (not https)", "http://fcm.googleapis.com/fcm/send/abc"],
    ["unknown host", "https://push.example.com/abc"],
    ["look-alike suffix", "https://fcm.googleapis.com.evil.test/abc"],
    ["look-alike prefix", "https://evilfcm.googleapis.com/abc"],
    ["bare wildcard parent", "https://notify.windows.com/abc"],
    ["wildcard look-alike", "https://x.notify.windows.com.evil.test/abc"],
    ["apple sub-domain not listed", "https://api.push.apple.com/abc"],
    ["credentials in the URL", "https://user:pass@fcm.googleapis.com/abc"],
    ["other port", "https://fcm.googleapis.com:8443/abc"],
    ["not a URL", "fcm.googleapis.com/abc"],
    ["empty", ""],
    ["too long", `https://fcm.googleapis.com/${"a".repeat(1100)}`],
    ["not a string", 42],
    ["javascript scheme", "javascript:alert(1)"],
  ])("refuses %s", (_label, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });
});

describe("isPushKey", () => {
  it.each([P256DH, AUTH, `${AUTH}==`])("accepts base64url %s", (value) => expect(isPushKey(value)).toBe(true));
  it.each([["short", "abc"], ["standard base64 +/", "ab+cd/efghijklmnopqrst"], ["spaces", "abcd efghijklmnopqrst"], ["too long", "a".repeat(257)], ["number", 12]])(
    "refuses %s",
    (_label, value) => expect(isPushKey(value)).toBe(false)
  );
});

describe("safePushUrl", () => {
  it.each([
    ["/field", "/field"],
    ["/team/absences?tab=team", "/team/absences?tab=team"],
    ["https://evil.test/phish", "/field"],
    ["//evil.test/phish", "/field"],
    ["/\\evil.test", "/field"],
    ["field", "/field"],
    [null, "/field"],
  ])("%s → %s", (input, expected) => expect(safePushUrl(input)).toBe(expected));
});

describe("buildPushPayload", () => {
  it("keeps title, body, url and tag and adds the app icon and badge", () => {
    expect(buildPushPayload({ title: "Assigned to PRJ-1", body: "Site A", url: "/field", tag: "assignment_created:1" })).toEqual({
      title: "Assigned to PRJ-1",
      body: "Site A",
      url: "/field",
      tag: "assignment_created:1",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-72.png",
    });
  });

  it("clips long texts with an ellipsis and collapses whitespace", () => {
    const payload = buildPushPayload({ title: "T".repeat(400), body: `a\n\n  b ${"x".repeat(600)}`, url: "/x" });
    expect(payload.title).toHaveLength(PUSH_TITLE_MAX);
    expect(payload.title.endsWith("…")).toBe(true);
    expect(payload.body).toHaveLength(PUSH_BODY_MAX);
    expect(payload.body.startsWith("a b x")).toBe(true);
  });

  it("falls back to the app name, no tag and /field for unsafe or missing values", () => {
    expect(buildPushPayload({ title: "  ", body: "", url: "https://evil.test", tag: "" })).toMatchObject({ title: "ROBY-HUB", body: "", url: "/field", tag: null });
  });

  it("serialises under the 4 KB Web Push payload limit even at the maxima", () => {
    const payload = buildPushPayload({ title: "é".repeat(500), body: "€".repeat(2000), url: `/${"a".repeat(1000)}`, tag: "t".repeat(500) });
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBeLessThan(4000);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps the input order and never exceeds the limit", async () => {
    let inFlight = 0;
    let peak = 0;
    const result = await mapWithConcurrency([5, 1, 4, 2, 3, 0, 6], 3, async (value) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, value));
      inFlight -= 1;
      return value * 10;
    });
    expect(result).toEqual([50, 10, 40, 20, 30, 0, 60]);
    expect(peak).toBe(3);
  });

  it("handles an empty list", async () => {
    expect(await mapWithConcurrency([], 5, async () => 1)).toEqual([]);
  });
});

describe("validators", () => {
  const valid = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: P256DH, auth: AUTH } };

  it("accepts a browser subscription JSON and drops unknown keys", () => {
    const parsed = pushSubscribeSchema.parse({ ...valid, expirationTime: null, userId: "64b000000000000000000001", companyId: "x" });
    expect(parsed).toEqual({ ...valid, expirationTime: null });
  });

  it.each([
    ["endpoint off the allow-list", { ...valid, endpoint: "https://push.example.com/x" }, "endpoint"],
    ["missing keys", { endpoint: valid.endpoint }, "keys"],
    ["invalid p256dh", { ...valid, keys: { p256dh: "x", auth: AUTH } }, "keys.p256dh"],
  ])("refuses %s", (_label, body, path) => {
    const result = pushSubscribeSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toContain(path);
  });

  it("unsubscribe needs an endpoint", () => {
    expect(pushUnsubscribeSchema.safeParse({}).success).toBe(false);
    expect(pushUnsubscribeSchema.parse({ endpoint: " https://x " })).toEqual({ endpoint: "https://x" });
  });

  it.each([
    [{ push: false }, { push: false }],
    [{ email: true, sms: true }, { email: true, sms: true }],
    [{ phone: "+352 621 123 456" }, { phone: "+352621123456" }],
    [{ phone: "+33 (6) 12-34-56-78" }, { phone: "+33612345678" }],
    [{ phone: "" }, { phone: "" }],
    [{ phone: null }, { phone: null }],
  ])("notification prefs %j", (body, expected) => {
    expect(notificationPrefsSchema.parse(body)).toEqual(expected);
  });

  it.each([[{}], [{ push: "yes" }], [{ phone: "0621123456" }], [{ phone: "+0352621" }], [{ phone: "+3526" }], [{ role: "administrator" }]])("refuses prefs %j", (body) => {
    expect(notificationPrefsSchema.safeParse(body).success).toBe(false);
  });
});

describe("manifest and public PWA paths", () => {
  it("describes an installable standalone app with 192/512 icons, maskable variants and /dashboard start", () => {
    const value = manifest();
    expect(value).toMatchObject({ name: "ROBY-HUB", short_name: "ROBY-HUB", display: "standalone", start_url: "/dashboard", scope: "/" });
    const sizes = (value.icons ?? []).map((icon) => `${icon.sizes}:${icon.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(["192x192:any", "512x512:any", "192x192:maskable", "512x512:maskable"]));
    expect(value.theme_color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it.each([
    ["/sw.js", true],
    ["/manifest.webmanifest", true],
    ["/icons/icon-192.png", true],
    ["/icons", true],
    ["/iconsx", false],
    ["/sw.js.map", false],
    ["/dashboard", false],
  ])("%s public: %s", (pathname, expected) => expect(isPwaPublicPath(pathname)).toBe(expected));
});
