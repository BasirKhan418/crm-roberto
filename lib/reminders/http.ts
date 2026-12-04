/**
 * M05/B5: helpers of the reminder routes (server-only).
 */
import { safeEqualSecret } from "@/lib/security/secret-compare";
import { after } from "next/server";

import { testOverrideEnv } from "@/lib/testing/test-routes";

/**
 * "Now" of a dispatcher run. The `asOf` override (an ISO instant) exists only on test servers (testOverrideEnv, M05-D39)
 * (01-TESTING-STRATEGY §5 test-only overrides) and is ignored otherwise (unit-tested).
 */
export function dispatcherNow(asOf: string | null | undefined, now: Date = new Date(), env: string | undefined = testOverrideEnv()): Date {
  if (env !== "test" || !asOf) return now;
  const parsed = new Date(asOf);
  return Number.isNaN(parsed.getTime()) ? now : parsed;
}

/** M10 (A08): constant-time check of the cron secret read by readCronSecret(); false when CRON_SECRET is unset. */
export function isCronSecretValid(headers: Headers): boolean {
  return safeEqualSecret(readCronSecret(headers), process.env.CRON_SECRET || "");
}

/** Same secret handling as /api/cron/reminders: `x-cron-secret` header or `Authorization: Bearer <CRON_SECRET>`. */
export function readCronSecret(headers: Headers): string {
  const explicit = headers.get("x-cron-secret")?.trim();
  if (explicit) return explicit;
  const authorization = headers.get("authorization")?.trim();
  if (authorization?.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim();
  return "";
}

/**
 * Runs `task` after the response is sent (Next.js after(): the platform keeps the function alive until it ends).
 * Outside a request scope (scripts, integration tests calling handlers directly) it runs inline. Never throws.
 */
export async function runAfterResponse(label: string, task: () => Promise<unknown>): Promise<void> {
  const guarded = async () => {
    try {
      await task();
    } catch (error) {
      console.error(`[${label}] background task failed`, error);
    }
  };
  try {
    after(guarded);
  } catch {
    await guarded();
  }
}
