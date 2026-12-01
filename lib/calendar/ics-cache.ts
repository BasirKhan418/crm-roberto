/**
 * M03-D71: in-process cache of built ICS feeds (server-only, used by GET /api/calendar/ics/[token]).
 *
 * Calendar clients poll the same URL repeatedly (Apple every 5 minutes, often from several devices; the response
 * already says `Cache-Control: private, max-age=900`). The route checks the rate limit, the token, the user, the
 * company and the permissions on EVERY request and only then reads this cache, so a revoked token, a suspended
 * company or a removed permission takes effect immediately. A cached body is at most ICS_CACHE_TTL_MS old.
 *
 * The key covers everything the body depends on (user, company, role, locale, effective access, feature flags,
 * company name, base URL); bounded LRU by entries and bytes. Per instance (serverless instances do not share it).
 */
import { createHash } from "crypto";

export const ICS_CACHE_TTL_MS = 60_000;
export const ICS_CACHE_MAX_ENTRIES = 200;
export const ICS_CACHE_MAX_BYTES = 32 * 1024 * 1024;

type Entry = { body: string; expiresAt: number; bytes: number };

/** Map insertion order = least recently used first. */
const entries = new Map<string, Entry>();
let totalBytes = 0;

export function icsCacheKey(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function remove(key: string) {
  const entry = entries.get(key);
  if (!entry) return;
  entries.delete(key);
  totalBytes -= entry.bytes;
}

export function readIcsCache(key: string, now = Date.now()): string | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    remove(key);
    return null;
  }
  // Refresh the LRU position.
  entries.delete(key);
  entries.set(key, entry);
  return entry.body;
}

export function writeIcsCache(key: string, body: string, now = Date.now()): void {
  const bytes = body.length * 2; // UTF-16 in memory
  remove(key);
  if (bytes > ICS_CACHE_MAX_BYTES) return;
  while (entries.size >= ICS_CACHE_MAX_ENTRIES || (entries.size > 0 && totalBytes + bytes > ICS_CACHE_MAX_BYTES)) {
    const oldest = entries.keys().next().value as string;
    remove(oldest);
  }
  entries.set(key, { body, expiresAt: now + ICS_CACHE_TTL_MS, bytes });
  totalBytes += bytes;
}

/** Tests only. */
export function resetIcsCache(): void {
  entries.clear();
  totalBytes = 0;
}

export function icsCacheStats(): { entries: number; bytes: number } {
  return { entries: entries.size, bytes: totalBytes };
}
