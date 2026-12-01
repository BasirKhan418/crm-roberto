/**
 * M03/B3 (M03-D1): Redis lock for cron passes that must not overlap (Vercel can trigger twice).
 * - Redis configured and reachable: acquireLock/releaseLock (lib/cron/redis-lock.ts); lock held → skipped.
 * - Redis not configured or unreachable (tests, local dev, outage): the pass runs unlocked. Passes using this
 *   helper must stay idempotent on their own (conditional updates), so a double run never double-sends.
 */
import { acquireLock, releaseLock } from "@/lib/cron/redis-lock";

const REDIS_TIMEOUT_MS = 1000;

function redisConfigured(): boolean {
  return Boolean(process.env.REDIS_HOST && process.env.REDIS_PASSWORD);
}

async function tryAcquire(key: string, ttlSeconds: number): Promise<"acquired" | "held" | "unavailable"> {
  if (!redisConfigured()) return "unavailable";
  try {
    const acquired = await Promise.race([
      acquireLock(key, ttlSeconds),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("redis timeout")), REDIS_TIMEOUT_MS)),
    ]);
    return acquired ? "acquired" : "held";
  } catch (error) {
    console.warn("[cron] Redis lock unavailable, running unlocked", { key, error: error instanceof Error ? error.message : String(error) });
    return "unavailable";
  }
}

export async function withOptionalLock<T>(key: string, ttlSeconds: number, work: () => Promise<T>): Promise<{ ran: true; locked: boolean; result: T } | { ran: false; reason: "locked" }> {
  const state = await tryAcquire(key, ttlSeconds);
  if (state === "held") return { ran: false, reason: "locked" };
  try {
    return { ran: true, locked: state === "acquired", result: await work() };
  } finally {
    if (state === "acquired") await releaseLock(key).catch(() => undefined);
  }
}
