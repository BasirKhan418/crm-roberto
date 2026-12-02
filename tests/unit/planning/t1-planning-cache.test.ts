/**
 * M05/T1: the 30 s planning cache (lib/planning/cache.ts, M05-D7) without a database: key derivation per company +
 * query + financial flag, TTL expiry, bounded in-process map (oldest evicted at 500 entries), invalidation by company
 * prefix only, and the Redis path with a fake client: GET/SET EX 30, SCAN + DEL over several cursor pages, lazy
 * connect, garbage values, Redis errors and timeouts falling back to the in-process map (never throwing).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeRedis = {
  status: string;
  store: Map<string, string>;
  connect: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  scan: ReturnType<typeof vi.fn>;
  del: ReturnType<typeof vi.fn>;
};

const redisControl = vi.hoisted(() => ({ client: null as unknown, throwOnConnect: false }));
vi.mock("@/utils/otp/connectRedis", () => ({
  default: () => {
    if (redisControl.throwOnConnect) throw new Error("REDIS_HOST environment variable is required");
    return redisControl.client;
  },
}));

import {
  invalidatePlanningCache,
  memoryPlanningCacheSize,
  PLANNING_CACHE_TTL_SECONDS,
  planningCacheKey,
  planningCachePrefix,
  readPlanningCache,
  writePlanningCache,
} from "@/lib/planning/cache";

function fakeRedis(): FakeRedis {
  const store = new Map<string, string>();
  let snapshot: string[] = [];
  const client: FakeRedis = {
    status: "wait",
    store,
    connect: vi.fn(async () => {
      client.status = "ready";
    }),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
      return "OK";
    }),
    // Two cursor pages over the matching keys seen at cursor "0": the first half, then the rest.
    scan: vi.fn(async (cursor: string, _match: string, pattern: string) => {
      if (cursor === "0") snapshot = [...store.keys()].filter((key) => key.startsWith(pattern.replace(/\*$/, "")));
      const half = Math.ceil(snapshot.length / 2);
      return cursor === "0" ? ["7", snapshot.slice(0, half)] : ["0", snapshot.slice(half)];
    }),
    del: vi.fn(async (...keys: string[]) => {
      for (const key of keys) store.delete(key);
      return keys.length;
    }),
  };
  return client;
}

const COMPANY = "64b0000000000000000000a1";
const OTHER = "64b0000000000000000000b2";

const saved = { host: process.env.REDIS_HOST, password: process.env.REDIS_PASSWORD };
function useRedis(on: boolean) {
  if (on) {
    process.env.REDIS_HOST = "127.0.0.1";
    process.env.REDIS_PASSWORD = "secret";
  } else {
    delete process.env.REDIS_HOST;
    delete process.env.REDIS_PASSWORD;
  }
}

beforeEach(async () => {
  useRedis(false);
  redisControl.client = null;
  redisControl.throwOnConnect = false;
  await invalidatePlanningCache(COMPANY);
  await invalidatePlanningCache(OTHER);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (saved.host === undefined) delete process.env.REDIS_HOST;
  else process.env.REDIS_HOST = saved.host;
  if (saved.password === undefined) delete process.env.REDIS_PASSWORD;
  else process.env.REDIS_PASSWORD = saved.password;
});

describe("planningCacheKey", () => {
  it("is stable for the same company + parts and prefixed by the company", () => {
    const parts = { from: "2026-12-07", to: "2026-12-13", granularity: "week", financials: true };
    const key = planningCacheKey(COMPANY, parts);
    expect(key).toBe(planningCacheKey(COMPANY, { ...parts }));
    expect(key.startsWith(planningCachePrefix(COMPANY))).toBe(true);
    expect(key).toMatch(/^planning:64b0000000000000000000a1:[0-9a-f]{64}$/);
  });

  it.each([
    ["another company", OTHER, { financials: true }],
    ["without projectFinancials", COMPANY, { financials: false }],
    ["another search (accents)", COMPANY, { financials: true, search: "Échafaudage" }],
    ["empty search vs none", COMPANY, { financials: true, search: "" }],
    ["null supervisor vs none", COMPANY, { financials: true, supervisorId: null }],
  ])("differs for %s", (_label, company, parts) => {
    expect(planningCacheKey(company, parts)).not.toBe(planningCacheKey(COMPANY, { financials: true }));
  });
});

describe("in-process cache (no Redis)", () => {
  it("round-trips a value until the 30 s TTL, then forgets it", async () => {
    const key = planningCacheKey(COMPANY, { probe: "ttl" });
    const now = Date.UTC(2026, 11, 7, 8);
    await writePlanningCache(key, { projects: [{ name: "Chantier Ünïcode" }] }, now);
    expect(await readPlanningCache(key, now + PLANNING_CACHE_TTL_SECONDS * 1000 - 1)).toEqual({ projects: [{ name: "Chantier Ünïcode" }] });
    expect(await readPlanningCache(key, now + PLANNING_CACHE_TTL_SECONDS * 1000)).toBeNull();
    // The expired entry is dropped, not only hidden.
    expect(memoryPlanningCacheSize(COMPANY)).toBe(0);
  });

  it("returns null for an unknown key", async () => {
    expect(await readPlanningCache(planningCacheKey(COMPANY, { probe: "missing" }))).toBeNull();
  });

  it.each([[0], [""], [false], [[]], [{}]])("stores falsy / empty JSON values faithfully (%j)", async (value) => {
    const key = planningCacheKey(COMPANY, { probe: JSON.stringify(value) });
    await writePlanningCache(key, value);
    // `0`, "" and false serialise to non-empty JSON strings, so they are read back (not mistaken for a miss).
    expect(await readPlanningCache(key)).toEqual(value);
  });

  it("invalidates one company's keys only", async () => {
    await writePlanningCache(planningCacheKey(COMPANY, { a: 1 }), 1);
    await writePlanningCache(planningCacheKey(COMPANY, { a: 2 }), 2);
    await writePlanningCache(planningCacheKey(OTHER, { a: 1 }), 3);
    expect(memoryPlanningCacheSize(COMPANY)).toBe(2);
    await invalidatePlanningCache({ toString: () => COMPANY });
    expect(memoryPlanningCacheSize(COMPANY)).toBe(0);
    expect(memoryPlanningCacheSize(OTHER)).toBe(1);
    expect(await readPlanningCache(planningCacheKey(OTHER, { a: 1 }))).toBe(3);
  });

  it("a company id that is a prefix of another never invalidates the other's keys", async () => {
    const short = "64b0";
    await writePlanningCache(planningCacheKey(COMPANY, { a: 1 }), 1);
    await invalidatePlanningCache(short);
    expect(memoryPlanningCacheSize(COMPANY)).toBe(1);
  });

  it("is bounded: the 501st entry evicts the oldest one", async () => {
    const before = memoryPlanningCacheSize();
    const now = Date.now();
    const keys = Array.from({ length: 500 - before }, (_, index) => planningCacheKey(COMPANY, { fill: index }));
    for (const key of keys) await writePlanningCache(key, 1, now);
    expect(memoryPlanningCacheSize()).toBe(500);
    const extra = planningCacheKey(COMPANY, { fill: "extra" });
    await writePlanningCache(extra, 2, now);
    expect(memoryPlanningCacheSize()).toBe(500);
    expect(await readPlanningCache(extra, now)).toBe(2);
    expect(await readPlanningCache(keys[0], now)).toBeNull();
    expect(await readPlanningCache(keys[1], now)).toBe(1);
  });
});

describe("Redis path (fake client)", () => {
  it("connects lazily, writes with SET EX 30 and reads from Redis (the in-process map stays empty)", async () => {
    useRedis(true);
    const redis = fakeRedis();
    redisControl.client = redis;
    const key = planningCacheKey(COMPANY, { probe: "redis" });
    await writePlanningCache(key, { ok: true });
    expect(redis.connect).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(key, JSON.stringify({ ok: true }), "EX", PLANNING_CACHE_TTL_SECONDS);
    expect(memoryPlanningCacheSize(COMPANY)).toBe(0);
    expect(await readPlanningCache(key)).toEqual({ ok: true });
    expect(redis.get).toHaveBeenCalledWith(key);
    expect(redis.connect).toHaveBeenCalledTimes(1); // already "ready"
  });

  it("invalidation SCANs every cursor page with the company prefix and DELs the keys, other companies kept", async () => {
    useRedis(true);
    const redis = fakeRedis();
    redis.status = "ready";
    redisControl.client = redis;
    for (let index = 0; index < 5; index += 1) await writePlanningCache(planningCacheKey(COMPANY, { page: index }), index);
    await writePlanningCache(planningCacheKey(OTHER, { page: 0 }), "other");
    await invalidatePlanningCache(COMPANY);
    expect(redis.scan).toHaveBeenCalledTimes(2);
    expect(redis.scan.mock.calls[0]).toEqual(["0", "MATCH", `planning:${COMPANY}:*`, "COUNT", 200]);
    expect(redis.scan.mock.calls[1][0]).toBe("7");
    expect(redis.del).toHaveBeenCalledTimes(2);
    expect([...redis.store.keys()]).toEqual([planningCacheKey(OTHER, { page: 0 })]);
  });

  it("a scan page without keys does not call DEL", async () => {
    useRedis(true);
    const redis = fakeRedis();
    redis.status = "ready";
    redisControl.client = redis;
    await invalidatePlanningCache(COMPANY);
    expect(redis.scan).toHaveBeenCalledTimes(2);
    expect(redis.del).not.toHaveBeenCalled();
  });

  it("a garbage value in Redis is a miss, not an exception", async () => {
    useRedis(true);
    const redis = fakeRedis();
    redisControl.client = redis;
    const key = planningCacheKey(COMPANY, { probe: "garbage" });
    redis.store.set(key, "{not json");
    expect(await readPlanningCache(key)).toBeNull();
  });

  it("Redis errors fall back to the in-process map and are logged once per call", async () => {
    useRedis(true);
    const redis = fakeRedis();
    redis.get.mockRejectedValue(new Error("ECONNREFUSED"));
    redis.set.mockRejectedValue(new Error("ECONNREFUSED"));
    redis.scan.mockRejectedValue(new Error("ECONNREFUSED"));
    redisControl.client = redis;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const key = planningCacheKey(COMPANY, { probe: "fallback" });
    await writePlanningCache(key, { fallback: 1 });
    expect(memoryPlanningCacheSize(COMPANY)).toBe(1);
    expect(await readPlanningCache(key)).toEqual({ fallback: 1 });
    await invalidatePlanningCache(COMPANY);
    expect(memoryPlanningCacheSize(COMPANY)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(String(warn.mock.calls[0][0])).toContain("[planning cache] Redis unavailable");
  });

  it("a missing Redis client (connect throws) also falls back without throwing", async () => {
    useRedis(true);
    redisControl.throwOnConnect = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const key = planningCacheKey(COMPANY, { probe: "no-client" });
    await expect(writePlanningCache(key, 5)).resolves.toBeUndefined();
    expect(await readPlanningCache(key)).toBe(5);
    await expect(invalidatePlanningCache(COMPANY)).resolves.toBeUndefined();
  });

  it("a Redis call slower than 500 ms times out and falls back", async () => {
    useRedis(true);
    const redis = fakeRedis();
    redis.status = "ready";
    redis.get.mockImplementation(() => new Promise(() => undefined));
    redisControl.client = redis;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const started = Date.now();
    expect(await readPlanningCache(planningCacheKey(COMPANY, { probe: "slow" }))).toBeNull();
    expect(Date.now() - started).toBeGreaterThanOrEqual(450);
    expect(warn.mock.calls[0][1]).toEqual({ error: "redis timeout" });
  });

  it("only REDIS_HOST without a password is treated as not configured (memory only, no client created)", async () => {
    process.env.REDIS_HOST = "127.0.0.1";
    delete process.env.REDIS_PASSWORD;
    const redis = fakeRedis();
    redisControl.client = redis;
    const key = planningCacheKey(COMPANY, { probe: "half-config" });
    await writePlanningCache(key, 1);
    expect(redis.set).not.toHaveBeenCalled();
    expect(memoryPlanningCacheSize(COMPANY)).toBe(1);
  });
});
