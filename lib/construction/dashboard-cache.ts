/**
 * M08/B3: 60 s cache of GET /api/construction/dashboard responses (server-only).
 *
 * Key  = cd:<companyId>:<version>:<sha1(query + includeFinancials + restricted user + asOf rounded to the minute)>
 * Version = per-company counter cd:ver:<companyId>. Invalidation = INCR of that counter (O(1), no key scans): every
 * older key becomes unreachable and expires by its TTL.
 *
 * Store: Redis (utils/otp/connectRedis.ts) when configured and reachable, shared by every instance. Redis is
 * OPTIONAL: when it is not configured or fails, the request never fails; it uses an in-process bounded map with
 * in-process version counters (tests, local dev, Redis outage — the same fallback as the M05 planning cache), and a
 * warning is logged at most once a minute. invalidateConstructionDashboard() bumps BOTH stores and never throws.
 */
import { createHash } from "crypto";

import setConnectionRedis from "@/utils/otp/connectRedis";

export const DASHBOARD_CACHE_TTL_SECONDS = 60;
const MEMORY_MAX_ENTRIES = 500;
const REDIS_TIMEOUT_MS = 500;
const WARN_INTERVAL_MS = 60_000;

type MemoryEntry = { value: string; expiresAt: number };
const memory = new Map<string, MemoryEntry>();
const memoryVersions = new Map<string, number>();
let lastWarnAt = 0;

export const dashboardVersionKey = (companyId: string) => `cd:ver:${companyId}`;

function redisConfigured(): boolean {
  return Boolean(process.env.REDIS_HOST && process.env.REDIS_PASSWORD);
}

function warn(error: unknown) {
  const now = Date.now();
  if (now - lastWarnAt < WARN_INTERVAL_MS) return;
  lastWarnAt = now;
  console.warn("[construction dashboard cache] Redis unavailable, using the in-process cache", {
    error: error instanceof Error ? error.message : String(error),
  });
}

/** Runs `work` on Redis; undefined when Redis is not configured or fails (never throws). */
async function withRedis<T>(work: (redis: ReturnType<typeof setConnectionRedis>) => Promise<T>): Promise<T | undefined> {
  if (!redisConfigured()) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const redis = setConnectionRedis();
    const run = async () => {
      if (redis.status === "wait") await redis.connect();
      return work(redis);
    };
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("redis timeout")), REDIS_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    warn(error);
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Version used in the cache key: Redis counter when reachable ("r<n>"), else the in-process one ("m<n>"). */
export async function dashboardCacheVersion(companyId: string): Promise<string> {
  const remote = await withRedis((redis) => redis.get(dashboardVersionKey(companyId)));
  if (remote !== undefined) return `r${remote ?? "0"}`;
  return `m${memoryVersions.get(companyId) ?? 0}`;
}

export function dashboardCacheKey(companyId: string, version: string, parts: Record<string, unknown>): string {
  return `cd:${companyId}:${version}:${createHash("sha1").update(JSON.stringify(parts)).digest("hex")}`;
}

/** asOf rounded down to the minute (cache key part). */
export function minuteOf(at: Date): string {
  return new Date(Math.floor(at.getTime() / 60_000) * 60_000).toISOString();
}

export async function readDashboardCache<T>(key: string, now = Date.now()): Promise<T | null> {
  const raw = key.split(":")[2]?.startsWith("r") ? await withRedis((redis) => redis.get(key)) : readMemory(key, now);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function readMemory(key: string, now: number): string | null {
  const entry = memory.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    memory.delete(key);
    return null;
  }
  return entry.value;
}

export async function writeDashboardCache(key: string, value: unknown, now = Date.now()): Promise<void> {
  try {
    const raw = JSON.stringify(value);
    if (key.split(":")[2]?.startsWith("r")) {
      await withRedis((redis) => redis.set(key, raw, "EX", DASHBOARD_CACHE_TTL_SECONDS));
      return;
    }
    if (memory.size >= MEMORY_MAX_ENTRIES) {
      for (const [entryKey, entry] of memory) {
        if (entry.expiresAt <= now || memory.size >= MEMORY_MAX_ENTRIES) memory.delete(entryKey);
        if (memory.size < MEMORY_MAX_ENTRIES) break;
      }
    }
    memory.set(key, { value: raw, expiresAt: now + DASHBOARD_CACHE_TTL_SECONDS * 1000 });
  } catch (error) {
    warn(error);
  }
}

/**
 * Makes every cached dashboard of the company stale (INCR of the version, both stores). Call it after any write
 * that changes a dashboard number (projects, work items, progress, amendments, invoices, payments, material
 * requirements, purchase orders, assignments, absences). Never throws, never blocks a write for long (500 ms Redis
 * timeout).
 */
export async function invalidateConstructionDashboard(companyId: unknown): Promise<void> {
  try {
    const id = String(companyId ?? "");
    if (!/^[a-f0-9]{24}$/i.test(id)) return;
    memoryVersions.set(id, (memoryVersions.get(id) ?? 0) + 1);
    for (const key of memory.keys()) {
      if (key.startsWith(`cd:${id}:`)) memory.delete(key);
    }
    await withRedis((redis) => redis.incr(dashboardVersionKey(id)));
  } catch (error) {
    warn(error);
  }
}

/** Fire-and-forget variant for write paths that must not await (never throws, never rejects). */
export function invalidateConstructionDashboardSoon(companyId: unknown): void {
  void invalidateConstructionDashboard(companyId).catch(() => undefined);
}

/** Test helpers. */
export function memoryDashboardVersion(companyId: string): number {
  return memoryVersions.get(companyId) ?? 0;
}
export function memoryDashboardCacheSize(companyId?: string): number {
  if (!companyId) return memory.size;
  return [...memory.keys()].filter((key) => key.startsWith(`cd:${companyId}:`)).length;
}
