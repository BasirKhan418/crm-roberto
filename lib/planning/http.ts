/**
 * M05/B1: helpers of the planning routes (server-only).
 */
import { businessToday } from "@/lib/calendar/view";
import { isDayString } from "@/lib/planning/constants";

/**
 * "Today" of planning responses. The `asOf` override exists only when NODE_ENV=test (01-TESTING-STRATEGY §5) and is
 * ignored otherwise (unit-tested).
 */
export function planningToday(asOf: string | null | undefined, now: Date = new Date(), env: string | undefined = process.env.NODE_ENV): string {
  if (env === "test" && isDayString(asOf)) return asOf;
  return businessToday(now);
}

/** The `x-no-cache: 1` bypass, test only (01-TESTING-STRATEGY §5). */
export function bypassesCache(header: string | null, env: string | undefined = process.env.NODE_ENV): boolean {
  return env === "test" && header === "1";
}
