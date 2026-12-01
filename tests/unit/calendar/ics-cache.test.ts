/**
 * M03-D71: the in-process ICS body cache (lib/calendar/ics-cache.ts): TTL, LRU by entries and bytes, stable keys.
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  ICS_CACHE_MAX_BYTES,
  ICS_CACHE_MAX_ENTRIES,
  ICS_CACHE_TTL_MS,
  icsCacheKey,
  icsCacheStats,
  readIcsCache,
  resetIcsCache,
  writeIcsCache,
} from "@/lib/calendar/ics-cache";

beforeEach(resetIcsCache);

describe("ICS cache", () => {
  it("returns a body until the TTL, then forgets it", () => {
    writeIcsCache("k", "BEGIN:VCALENDAR", 1_000);
    expect(readIcsCache("k", 1_000 + ICS_CACHE_TTL_MS - 1)).toBe("BEGIN:VCALENDAR");
    expect(readIcsCache("k", 1_000 + ICS_CACHE_TTL_MS)).toBeNull();
    expect(icsCacheStats()).toEqual({ entries: 0, bytes: 0 });
    expect(readIcsCache("missing", 0)).toBeNull();
  });

  it("replaces an entry with the same key and keeps the byte count exact", () => {
    writeIcsCache("k", "aa", 0);
    writeIcsCache("k", "bbbb", 0);
    expect(readIcsCache("k", 0)).toBe("bbbb");
    expect(icsCacheStats()).toEqual({ entries: 1, bytes: 8 });
  });

  it("evicts the least recently used entry when full", () => {
    for (let index = 0; index < ICS_CACHE_MAX_ENTRIES; index += 1) writeIcsCache(`k${index}`, "x", 0);
    expect(readIcsCache("k0", 0)).toBe("x"); // k0 becomes the most recently used
    writeIcsCache("new", "x", 0);
    expect(icsCacheStats().entries).toBe(ICS_CACHE_MAX_ENTRIES);
    expect(readIcsCache("k1", 0)).toBeNull();
    expect(readIcsCache("k0", 0)).toBe("x");
    expect(readIcsCache("new", 0)).toBe("x");
  });

  it("evicts by bytes and never stores a body larger than the cap", () => {
    const half = "x".repeat(ICS_CACHE_MAX_BYTES / 4); // 2 bytes per UTF-16 unit → half the cap
    writeIcsCache("a", half, 0);
    writeIcsCache("b", half, 0);
    writeIcsCache("c", half, 0);
    expect(readIcsCache("a", 0)).toBeNull();
    expect(readIcsCache("b", 0)).toBe(half);
    expect(readIcsCache("c", 0)).toBe(half);
    writeIcsCache("huge", "x".repeat(ICS_CACHE_MAX_BYTES), 0);
    expect(readIcsCache("huge", 0)).toBeNull();
    expect(icsCacheStats().bytes).toBeLessThanOrEqual(ICS_CACHE_MAX_BYTES);
  });

  it("keys differ by every part (user, role, locale, access, base URL)", () => {
    const base = { userId: "u1", companyId: "c1", role: "manager", locale: "en", access: { view: { tasks: true } }, base: "https://a" };
    const key = icsCacheKey(base);
    expect(icsCacheKey({ ...base })).toBe(key);
    for (const change of [{ userId: "u2" }, { role: "technician" }, { locale: "fr" }, { access: { view: { tasks: false } } }, { base: "https://b" }]) {
      expect(icsCacheKey({ ...base, ...change })).not.toBe(key);
    }
  });
});
