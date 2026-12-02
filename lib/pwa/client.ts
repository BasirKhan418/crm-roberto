/**
 * M05/F3: pure, client-safe PWA and /field helpers (unit tested).
 */

/**
 * Automatic service-worker registration on page load (M05-D35): NEXT_PUBLIC_ENABLE_SW "1" forces it, "0" disables it,
 * otherwise only production builds register. The test server sets "0" so E2E runs never carry a worker they did not
 * ask for; the PWA spec registers /sw.js itself, and the "Enable notifications" gesture registers it when needed.
 */
export function shouldRegisterServiceWorker(env: { nodeEnv: string | undefined; flag: string | undefined }): boolean {
  const flag = (env.flag ?? "").trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  return env.nodeEnv === "production";
}

/** VAPID public key (base64url) → the Uint8Array PushManager.subscribe expects. Throws on an invalid key. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const trimmed = base64Url.trim();
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) throw new Error("invalid_vapid_key");
  const padding = "=".repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

/** iPhone / iPad (iPadOS reports a Mac user agent with touch points). */
export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPad|iPhone|iPod/.test(userAgent)) return true;
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

/** Running as an installed app (display-mode standalone, or iOS navigator.standalone). */
export function isStandaloneDisplay(displayModeStandalone: boolean, navigatorStandalone: boolean | undefined): boolean {
  return displayModeStandalone || navigatorStandalone === true;
}

export type PushSupport = "supported" | "ios_needs_install" | "unsupported";

/**
 * What the "Enable notifications" card can do on this browser. iOS only allows web push for a home-screen app
 * (16.4+), so Safari outside the installed app gets install instructions instead of a button.
 */
export function pushSupport(params: { hasNotification: boolean; hasServiceWorker: boolean; hasPushManager: boolean; ios: boolean; standalone: boolean }): PushSupport {
  if (params.ios && !params.standalone) return "ios_needs_install";
  if (params.hasNotification && params.hasServiceWorker && params.hasPushManager) return "supported";
  return "unsupported";
}

/** Google Maps search link of a site address (M05 §F3). Null without an address. */
export function mapsSearchUrl(address: string | null | undefined): string | null {
  const value = (address ?? "").trim();
  if (!value) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`;
}

/** tel: link of a phone number (spaces, dots, dashes and brackets removed). Null when nothing dialable remains. */
export function telHref(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/[\s().-]/g, "");
  if (!/^\+?\d{3,20}$/.test(digits)) return null;
  return `tel:${digits}`;
}

/** Morning / afternoon / evening greeting key from a Luxembourg "HH:mm" time. */
export function greetingKey(time: string): "morning" | "afternoon" | "evening" {
  const hour = Number(time.slice(0, 2));
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

export const INSTALL_DISMISSED_KEY = "roby.pwa.installDismissed.v1";
