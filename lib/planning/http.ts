/**
 * M05/B1: helpers of the planning routes (server-only).
 */
import { businessToday } from "@/lib/calendar/view";
import { isDayString } from "@/lib/planning/constants";
import { testOverrideEnv } from "@/lib/testing/test-routes";

/**
 * "Today" of planning responses. The `asOf` override exists only on test servers (testOverrideEnv, M05-D39) and is
 * ignored otherwise (unit-tested).
 */
export function planningToday(asOf: string | null | undefined, now: Date = new Date(), env: string | undefined = testOverrideEnv()): string {
  if (env === "test" && isDayString(asOf)) return asOf;
  return businessToday(now);
}

/** The `x-no-cache: 1` bypass, test only (01-TESTING-STRATEGY §5). */
export function bypassesCache(header: string | null, env: string | undefined = testOverrideEnv()): boolean {
  return env === "test" && header === "1";
}
