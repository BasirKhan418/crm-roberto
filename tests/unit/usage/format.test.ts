/** M06/F5: usage card helpers (bytes in EN/FR units, minutes rounded up, percent capped, 0 limit = 0 %). */
import { describe, expect, it } from "vitest";

import { formatBytes, formatBytesAs, secondsToMinutes, usagePercent } from "@/lib/usage/format";

describe("formatBytes", () => {
  it.each([
    [0, "en", "0 B"],
    [-5, "en", "0 B"],
    [Number.NaN, "fr", "0 o"],
    [512, "en", "512 B"],
    [1536, "en", "1.5 KB"],
    [1536, "fr", "1,5 Ko"],
    [10 * 1024 ** 3, "en", "10 GB"],
    [10 * 1024 ** 3, "fr", "10 Go"],
    [2.25 * 1024 ** 2, "en", "2.3 MB"],
    [5 * 1024 ** 5, "en", "5,120 TB"],
  ] as const)("%d (%s) → %s", (bytes, locale, text) => {
    expect(formatBytes(bytes, locale).replace(/ | /g, " ")).toBe(text.replace(/ | /g, " "));
  });
});

describe("secondsToMinutes", () => {
  it.each([
    [0, 0],
    [-1, 0],
    [1, 1],
    [60, 1],
    [61, 2],
    [Number.POSITIVE_INFINITY, 0],
  ])("%d s → %d min", (seconds, minutes) => {
    expect(secondsToMinutes(seconds)).toBe(minutes);
  });
});

describe("usagePercent", () => {
  it.each([
    [0, 100, 0],
    [50, 100, 50],
    [1, 3, 33],
    [150, 100, 100],
    [10, 0, 0],
    [10, -1, 0],
    [-5, 100, 0],
  ])("%d of %d → %d %%", (used, limit, percent) => {
    expect(usagePercent(used, limit)).toBe(percent);
  });
});

describe("formatBytesAs (test report v3 I21: one unit per meter)", () => {
  it.each([
    [0, 5 * 1024 ** 3, "fr", "0 Go"],
    [200 * 1024 ** 2, 5 * 1024 ** 3, "fr", "0,2 Go"],
    [1536, 0, "en", "1.5 KB"],
    [0, 0, "fr", "0 o"],
  ] as const)("%d bytes against %d → %s", (bytes, reference, locale, expected) => {
    expect(formatBytesAs(bytes, reference, locale)).toBe(expected);
  });
});
