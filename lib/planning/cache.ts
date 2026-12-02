/**
 * M05/B1: 30 s cache of GET /api/planning responses, per company + query + the caller's projectFinancials flag
 * (keys "planning:<companyId>:<hash>"). Redis when configured and reachable (shared by every instance), otherwise an
 * in-process bounded map (tests, local dev, Redis outage; M03-D1). Every assignment / absence / project / progress
 * write calls invalidatePlanningCache(companyId), which deletes the company's keys by prefix in both stores.
 * Server-only.
 */
import { createHash } from "crypto";

import setConnectionRedis from "@/utils/otp/connectRedis";

export const PLANNING_CACHE_TTL_SECONDS = 30;
const MEMORY_MAX_ENTRIES = 500;
const REDIS_TIMEOUT_MS = 500;

type MemoryEntry = { value: string; expiresAt: number };
const memory = new Map<string, MemoryEntry>();

function redisConfigured(): boolean {
  return Boolean(process.env.REDIS_HOST && process.env.REDIS_PASSWORD);
}

async function withRedis<T>(work: (redis: ReturnType<typeof setConnectionRedis>) => Promise<T>): Promise<T | undefined> {
  if (!redisConfigured()) return undefined;
  try {
    const redis = setConnectionRedis();
    if (redis.status === "wait") await redis.connect();
    return await Promise.race([
      work(redis),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("redis timeout")), REDIS_TIMEOUT_MS)),
    ]);
  } catch (error) {
    console.warn("[planning cache] Redis unavailable, using the in-process cache", { error: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

export function planningCachePrefix(companyId: string): string {
  return `planning:${companyId}:`;
}

export function planningCacheKey(companyId: string, parts: Record<string, unknown>): string {
  return `${planningCachePrefix(companyId)}${createHash("sha256").update(JSON.stringify(parts)).digest("hex")}`;
}

export async function readPlanningCache<T>(key: string, now = Date.now()): Promise<T | null> {
  const remote = await withRedis((redis) => redis.get(key));
  const raw = remote ?? readMemory(key, now);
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

export async function writePlanningCache(key: string, value: unknown, now = Date.now()): Promise<void> {
  const raw = JSON.stringify(value);
  const stored = await withRedis((redis) => redis.set(key, raw, "EX", PLANNING_CACHE_TTL_SECONDS));
  if (stored === "OK") return;
  if (memory.size >= MEMORY_MAX_ENTRIES) {
    for (const [entryKey, entry] of memory) {
      if (entry.expiresAt <= now || memory.size >= MEMORY_MAX_ENTRIES) memory.delete(entryKey);
      if (memory.size < MEMORY_MAX_ENTRIES) break;
    }
  }
  memory.set(key, { value: raw, expiresAt: now + PLANNING_CACHE_TTL_SECONDS * 1000 });
}

/** Drops every cached planning response of the company (both stores). Never throws. */
export async function invalidatePlanningCache(companyId: string | { toString(): string }): Promise<void> {
  const prefix = planningCachePrefix(String(companyId));
  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
  await withRedis(async (redis) => {
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 200);
      if (keys.length > 0) await redis.del(...keys);
      cursor = next;
    } while (cursor !== "0");
  });
}

/** Test helper: number of in-process entries of a company. */
export function memoryPlanningCacheSize(companyId?: string): number {
  if (!companyId) return memory.size;
  const prefix = planningCachePrefix(companyId);
  return [...memory.keys()].filter((key) => key.startsWith(prefix)).length;
}
