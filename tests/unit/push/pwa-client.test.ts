import { describe, expect, it } from "vitest";

import { getDefaultCrmLandingPath, canAccessCrmPath } from "@/lib/route-access";
import { greetingKey, isIosDevice, isStandaloneDisplay, mapsSearchUrl, pushSupport, shouldRegisterServiceWorker, telHref, urlBase64ToUint8Array } from "@/lib/pwa/client";

describe("shouldRegisterServiceWorker (M05-D35)", () => {
  it.each([
    [{ nodeEnv: "production", flag: undefined }, true],
    [{ nodeEnv: "production", flag: "" }, true],
    [{ nodeEnv: "production", flag: "0" }, false],
    [{ nodeEnv: "development", flag: "" }, false],
    [{ nodeEnv: "development", flag: "1" }, true],
    [{ nodeEnv: "test", flag: " 1 " }, true],
    [{ nodeEnv: "test", flag: "yes" }, false],
  ])("%o → %s", (env, expected) => expect(shouldRegisterServiceWorker(env)).toBe(expected));
});

describe("urlBase64ToUint8Array", () => {
  it("decodes the test VAPID public key into a 65-byte uncompressed P-256 point", () => {
    const bytes = urlBase64ToUint8Array("BKeSgAEipcfu4BR6O1kDGuCQS0VFBHG35Ai07U-LoPRxHVPyubNdEJOXX5TSKUlGHKIbpv1XVA504kelXZwewjM");
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
  });

  it("handles url-safe characters and missing padding", () => {
    expect(Array.from(urlBase64ToUint8Array("-_8"))).toEqual([0xfb, 0xff]);
    expect(Array.from(urlBase64ToUint8Array("AQID"))).toEqual([1, 2, 3]);
  });

  it("rejects a key that is not base64url", () => {
    expect(() => urlBase64ToUint8Array("not a key!")).toThrow("invalid_vapid_key");
    expect(() => urlBase64ToUint8Array("")).toThrow("invalid_vapid_key");
  });
});

describe("device detection", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15", 5, true],
    ["Mozilla/5.0 (iPad; CPU OS 16_4 like Mac OS X)", 5, true],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", 5, true],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", 0, false],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/120 Mobile", 5, false],
  ])("%s (%i touch points) → iOS %s", (ua, touch, expected) => expect(isIosDevice(ua, touch)).toBe(expected));

  it("is standalone from the display mode or iOS navigator.standalone", () => {
    expect(isStandaloneDisplay(true, undefined)).toBe(true);
    expect(isStandaloneDisplay(false, true)).toBe(true);
    expect(isStandaloneDisplay(false, false)).toBe(false);
    expect(isStandaloneDisplay(false, undefined)).toBe(false);
  });

  it("asks iOS Safari outside the installed app to install first", () => {
    const all = { hasNotification: true, hasServiceWorker: true, hasPushManager: true };
    expect(pushSupport({ ...all, ios: true, standalone: false })).toBe("ios_needs_install");
    expect(pushSupport({ ...all, ios: true, standalone: true })).toBe("supported");
    expect(pushSupport({ ...all, ios: false, standalone: false })).toBe("supported");
    expect(pushSupport({ ...all, hasPushManager: false, ios: false, standalone: false })).toBe("unsupported");
    expect(pushSupport({ ...all, hasNotification: false, ios: true, standalone: true })).toBe("unsupported");
  });
});

describe("field links", () => {
  it("builds a Google Maps search link with the encoded address", () => {
    expect(mapsSearchUrl("1 rue de la Gare, 1611 Luxembourg")).toBe("https://www.google.com/maps/search/?api=1&query=1%20rue%20de%20la%20Gare%2C%201611%20Luxembourg");
    expect(mapsSearchUrl("Place d'Armes & Co")).toBe("https://www.google.com/maps/search/?api=1&query=Place%20d'Armes%20%26%20Co");
    expect(mapsSearchUrl("  ")).toBeNull();
    expect(mapsSearchUrl(null)).toBeNull();
  });

  it.each([
    ["+352 621 123 456", "tel:+352621123456"],
    ["(0)621.12-34", "tel:06211234"],
    ["621", "tel:621"],
    ["call me", null],
    ["", null],
    [null, null],
  ])("tel link of %s", (phone, expected) => expect(telHref(phone)).toBe(expected));

  it.each([
    ["00:00", "morning"],
    ["11:59", "morning"],
    ["12:00", "afternoon"],
    ["17:59", "afternoon"],
    ["18:00", "evening"],
    ["23:30", "evening"],
  ] as const)("greeting at %s is %s", (time, expected) => expect(greetingKey(time)).toBe(expected));
});

describe("/field access and the technician landing (M05/F3)", () => {
  const on = { construction: true };
  const off = { construction: false };

  it("opens /field to construction companies only", () => {
    expect(canAccessCrmPath("/field", "technician", null, on)).toBe(true);
    expect(canAccessCrmPath("/field", "administrator", null, on)).toBe(true);
    expect(canAccessCrmPath("/field", "technician", null, off)).toBe(false);
    expect(canAccessCrmPath("/field", "technician", null, {})).toBe(false);
  });

  it("lands technicians on /field when construction is on, unchanged otherwise", () => {
    expect(getDefaultCrmLandingPath("technician", null, on)).toBe("/field");
    expect(getDefaultCrmLandingPath("technician", null, off)).not.toBe("/field");
    for (const role of ["administrator", "manager", "standard_user", "secretary", "read_only"]) {
      expect(getDefaultCrmLandingPath(role, null, on)).toBe(getDefaultCrmLandingPath(role, null, off));
    }
  });

  // Universal Planning spec (18 Dec 2026) §6: /planning and /team no longer need the construction licence; the
  // Business Center feature AND the module's view decide (every sector).
  it("gates /planning and /team on the Business Center + the module's view (not on construction)", () => {
    expect(canAccessCrmPath("/planning", "technician", null, on)).toBe(true);
    expect(canAccessCrmPath("/planning", "technician", null, off)).toBe(true);
    expect(canAccessCrmPath("/planning", "technician", null, { construction: false, businessCenter: false })).toBe(false);
    expect(canAccessCrmPath("/team/absences", "technician", null, on)).toBe(true);
    expect(canAccessCrmPath("/team/absences", "read_only", null, on)).toBe(true);
    expect(canAccessCrmPath("/team/absences", "administrator", null, off)).toBe(true);
    expect(canAccessCrmPath("/team/absences", "administrator", null, { businessCenter: false })).toBe(false);
  });
});
