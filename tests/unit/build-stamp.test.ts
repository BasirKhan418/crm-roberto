/**
 * Client report 18 Dec 2026 — Part 0. The tester must be able to see which build runs: the stamp comes from the
 * deployment (BUILD_ID, Vercel commit) or from git, and never makes a build fail when neither is there.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildInfo, buildLabel } from "@/lib/build-info";
import { computeBuildId, computeBuildStamp, formatBuildDate } from "@/lib/build-stamp";

afterEach(() => vi.unstubAllEnvs());

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

describe("build stamp", () => {
  it("prefers BUILD_ID, then the Vercel commit (shortened)", () => {
    expect(computeBuildId(env({ BUILD_ID: "rel-42", VERCEL_GIT_COMMIT_SHA: "0123456789abcdef" }))).toBe("rel-42");
    expect(computeBuildId(env({ VERCEL_GIT_COMMIT_SHA: "0123456789abcdef" }))).toBe("01234567");
  });

  it("falls back to the git commit, or to \"dev\", and never throws", () => {
    const id = computeBuildId(env({}));
    expect(id).toMatch(/^([0-9a-f]{7,12}\+?|dev)$/);
  });

  it("dates the build in UTC, to the minute", () => {
    const now = new Date("2026-12-18T21:05:09Z");
    expect(formatBuildDate(now)).toBe("2026-12-18 21:05");
    expect(computeBuildStamp(env({ BUILD_ID: "x" }), now)).toEqual({ id: "x", date: "2026-12-18 21:05" });
    expect(computeBuildStamp(env({ BUILD_ID: "x", BUILD_DATE: "2026-12-01 08:00" }), now).date).toBe("2026-12-01 08:00");
  });

  it("is readable in the app and in /api/health", async () => {
    vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "1ad762b1");
    vi.stubEnv("NEXT_PUBLIC_BUILD_DATE", "2026-12-18 21:05");
    expect(buildInfo()).toEqual({ id: "1ad762b1", date: "2026-12-18 21:05" });
    expect(buildLabel()).toBe("1ad762b1 · 2026-12-18 21:05 UTC");
  });

  it("says \"dev\" when the app was not built with a stamp", () => {
    vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "");
    vi.stubEnv("NEXT_PUBLIC_BUILD_DATE", "");
    expect(buildInfo()).toEqual({ id: "dev", date: null });
    expect(buildLabel()).toBe("dev");
  });
});
