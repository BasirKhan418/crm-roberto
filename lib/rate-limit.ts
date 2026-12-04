/**
 * M03/B3 (M03-D1): fixed-window rate limit for public token endpoints (ICS feed, share links).
 * Uses Redis (INCR + EXPIRE, shared by every instance) when it is configured and answers within 300 ms;
 * otherwise an in-process window (single instance: dev, tests, a Redis outage). Never throws.
 */
import setConnectionRedis from "@/utils/otp/connectRedis";

export type RateLimitResult = { allowed: boolean; count: number; limit: number; retryAfterSeconds: number };

const REDIS_TIMEOUT_MS = 300;
const memory = new Map<string, { count: number; resetAt: number }>();

function redisConfigured(): boolean {
  return Boolean(process.env.REDIS_HOST && process.env.REDIS_PASSWORD);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("redis timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function redisWindow(key: string, windowSeconds: number): Promise<{ count: number; ttl: number }> {
  const redis = setConnectionRedis();
  if (redis.status === "wait") await redis.connect();
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, windowSeconds);
  const ttl = await redis.ttl(key);
  return { count, ttl: ttl > 0 ? ttl : windowSeconds };
}

function memoryWindow(key: string, windowSeconds: number, now: number): { count: number; ttl: number } {
  const entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    memory.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    if (memory.size > 10_000) {
      for (const [stale, value] of memory) if (value.resetAt <= now) memory.delete(stale);
    }
    return { count: 1, ttl: windowSeconds };
  }
  entry.count += 1;
  return { count: entry.count, ttl: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
}

export async function consumeRateLimit(params: { key: string; limit: number; windowSeconds: number; now?: number }): Promise<RateLimitResult> {
  const key = `ratelimit:${params.key}`;
  let window: { count: number; ttl: number } | null = null;
  if (redisConfigured()) {
    try {
      window = await withTimeout(redisWindow(key, params.windowSeconds), REDIS_TIMEOUT_MS);
    } catch (error) {
      console.warn("[rate-limit] Redis unavailable, using the in-process window", { error: error instanceof Error ? error.message : String(error) });
    }
  }
  window ??= memoryWindow(key, params.windowSeconds, params.now ?? Date.now());
  return { allowed: window.count <= params.limit, count: window.count, limit: params.limit, retryAfterSeconds: window.ttl };
}

/**
 * M10: reads the current window WITHOUT counting a hit (login failure throttle). Redis when configured (same 300 ms
 * timeout), otherwise the in-process window. Never throws; an unknown key reads as { count: 0 }.
 */
export async function peekRateLimit(params: { key: string; now?: number }): Promise<{ count: number; retryAfterSeconds: number }> {
  const key = `ratelimit:${params.key}`;
  if (redisConfigured()) {
    try {
      const redis = setConnectionRedis();
      if (redis.status === "wait") await withTimeout(redis.connect(), REDIS_TIMEOUT_MS);
      const [raw, ttl] = await withTimeout(Promise.all([redis.get(key), redis.ttl(key)]), REDIS_TIMEOUT_MS);
      return { count: Number(raw ?? 0) || 0, retryAfterSeconds: ttl > 0 ? ttl : 0 };
    } catch (error) {
      console.warn("[rate-limit] Redis unavailable, using the in-process window", { error: error instanceof Error ? error.message : String(error) });
    }
  }
  const now = params.now ?? Date.now();
  const entry = memory.get(key);
  if (!entry || entry.resetAt <= now) return { count: 0, retryAfterSeconds: 0 };
  return { count: entry.count, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
}

/** Test helper: forget the in-process windows. */
export function resetMemoryRateLimits() {
  memory.clear();
}
