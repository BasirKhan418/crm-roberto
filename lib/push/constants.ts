/**
 * M05/B4: Web Push constants and pure helpers (no DB, no network): the push-service allow-list, subscription key
 * shapes and the notification payload sent to the service worker (public/sw.js).
 */

/** Hosts of the browser push services we accept subscriptions for (M05 §B4.6). `*.` = any sub-domain. */
export const PUSH_SERVICE_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "*.notify.windows.com", "web.push.apple.com"] as const;

export const PUSH_ENDPOINT_MAX = 1024;
export const PUSH_KEY_MAX = 256;
export const PUSH_USER_AGENT_MAX = 300;
/** Seconds a push service keeps an undelivered message (M05 §B4.5). */
export const PUSH_TTL_SECONDS = 3600;
/** Consecutive non-410 failures before a subscription is disabled (M05 §B4.5). */
export const PUSH_MAX_FAILURES = 5;
/** Parallel requests to the push services during a fan-out (500 recipients ≤ 30 s, 01-TESTING-STRATEGY §7). */
export const PUSH_CONCURRENCY = 25;
/** Per-request timeout towards a push service. */
export const PUSH_REQUEST_TIMEOUT_MS = 5000;

export const PUSH_TITLE_MAX = 120;
export const PUSH_BODY_MAX = 300;
export const PUSH_TAG_MAX = 120;

export const PUSH_ICON = "/icons/icon-192.png";
export const PUSH_BADGE = "/icons/badge-72.png";

export type PushUrgency = "high" | "normal";

export type PushMessage = {
  title: string;
  body: string;
  /** Same-origin path opened on click (absolute URLs are refused, see safePushUrl). */
  url: string;
  tag?: string | null;
};

export type PushPayload = { title: string; body: string; url: string; tag: string | null; icon: string; badge: string };

/** True when `endpoint` is an https URL of an allow-listed push service (exact host or listed sub-domain). */
export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > PUSH_ENDPOINT_MAX) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((allowed) => {
    if (allowed.startsWith("*.")) {
      const suffix = allowed.slice(1);
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === allowed;
  });
}

/** Subscription keys are base64url (p256dh: 65-byte EC point, auth: 16 bytes); padding tolerated. */
export function isPushKey(value: unknown): value is string {
  return typeof value === "string" && value.length >= 16 && value.length <= PUSH_KEY_MAX && /^[A-Za-z0-9_-]+={0,2}$/.test(value);
}

/** Only same-origin paths reach the service worker (no open redirect from a notification click). */
export function safePushUrl(url: unknown): string {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return "/field";
  return url.slice(0, 500);
}

function clip(value: unknown, max: number): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The JSON body the service worker's "push" handler reads (title, body, icon, badge, url, tag). */
export function buildPushPayload(message: PushMessage): PushPayload {
  const tag = clip(message.tag ?? "", PUSH_TAG_MAX);
  return {
    title: clip(message.title, PUSH_TITLE_MAX) || "ROBY HUB",
    body: clip(message.body, PUSH_BODY_MAX),
    url: safePushUrl(message.url),
    tag: tag || null,
    icon: PUSH_ICON,
    badge: PUSH_BADGE,
  };
}

/** Runs `work` over `items` with at most `limit` in flight; results keep the input order. */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}
