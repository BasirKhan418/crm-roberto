/**
 * M06/F4: pure state helpers of the conversation views (internal tab and external portal): merging the polled
 * newest page with the "Load older" pages of the cursor API ({ items, pagination: { limit, hasMore, nextBefore } }),
 * reading a 402 quota body, and grouping. Unit-tested in tests/unit/chat/ui-messages.test.ts.
 */
import type { UsageMetric } from "@/lib/usage/quotas";

/** Copy of USAGE_METRICS (lib/usage/quotas.ts imports mongoose: never in a client bundle); a unit test pins equality. */
export const UI_USAGE_METRICS: readonly UsageMetric[] = ["storageBytes", "voiceSeconds", "videoBytes", "transcriptionSeconds"];

export type CursorPagination = { limit: number; hasMore: boolean; nextBefore: string | null };
export type MessageLike = { _id: string; createdAt: string };

/** Chronological order (createdAt, then _id as the API's tiebreak), without duplicates (the newest copy wins). */
export function mergeMessages<T extends MessageLike>(...lists: ReadonlyArray<ReadonlyArray<T> | null | undefined>): T[] {
  const byId = new Map<string, T>();
  for (const list of lists) for (const item of list ?? []) byId.set(item._id, item);
  return [...byId.values()].sort((a, b) => {
    const delta = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (delta !== 0 && Number.isFinite(delta)) return delta;
    return a._id < b._id ? -1 : a._id > b._id ? 1 : 0;
  });
}

/**
 * Cursor of the next "Load older" request: the last older page's nextBefore once one was loaded, else the newest
 * page's. null = nothing older.
 */
export function olderCursor(latest: CursorPagination | null | undefined, olderPages: ReadonlyArray<{ pagination: CursorPagination }>): string | null {
  const last = olderPages.length > 0 ? olderPages[olderPages.length - 1].pagination : latest;
  if (!last || !last.hasMore) return null;
  return last.nextBefore ?? null;
}

export type QuotaDetails = { metric: UsageMetric; quota: number; used: number };

/** The 402 body { metric, quota, used } (M06-D9) or null when the body is not a quota error. */
export function readQuotaDetails(body: unknown): QuotaDetails | null {
  if (!body || typeof body !== "object") return null;
  const { metric, quota, used } = body as Record<string, unknown>;
  if (typeof metric !== "string" || !(UI_USAGE_METRICS as readonly string[]).includes(metric)) return null;
  if (typeof quota !== "number" || !Number.isFinite(quota) || typeof used !== "number" || !Number.isFinite(used)) return null;
  return { metric: metric as UsageMetric, quota, used };
}

/** Id of the newest message (to mark the thread read when it changes). */
export function newestMessageId(items: ReadonlyArray<MessageLike> | null | undefined): string | null {
  if (!items || items.length === 0) return null;
  return items[items.length - 1]._id;
}

/** Photos referenced by the loaded external messages, newest first, once each (shared-photos gallery). */
export function sharedPhotos<T extends { media?: ReadonlyArray<{ _id: string; title: string | null; kind: string }> }>(messages: ReadonlyArray<T>): Array<{ _id: string; title: string | null }> {
  const seen = new Set<string>();
  const out: Array<{ _id: string; title: string | null }> = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    for (const media of messages[index].media ?? []) {
      if (media.kind !== "photo" || seen.has(media._id)) continue;
      seen.add(media._id);
      out.push({ _id: media._id, title: media.title });
    }
  }
  return out;
}

/** Day key (Luxembourg calendar day, "YYYY-MM-DD") of a message, for the date separators of the log. */
export function messageDayKey(createdAt: string, timeZone = "Europe/Luxembourg"): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
