/**
 * M10 security review (A07): throttle of FAILED sign-ins on the Super Admin portal (the CRM and accountant logins
 * already lock the account after 5 failures, db/repository/auth.ts). Only failures count, so a correct password is
 * never slowed down by earlier successful logins; after LOGIN_FAILURE_LIMIT failures for the same IP + email inside
 * the window, the route answers 429 until the window ends. Redis-backed when configured (lib/rate-limit.ts).
 */
import { consumeRateLimit, peekRateLimit } from "@/lib/rate-limit";

export const LOGIN_FAILURE_LIMIT = 10;
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;

export type LoginPortal = "admin";

export function loginThrottleKey(portal: LoginPortal, ip: string | null, email: string): string {
  return `login-fail:${portal}:${ip || "unknown"}:${email.trim().toLowerCase()}`;
}

/** True when the IP + email already used up its failed attempts in the current window. */
export async function isLoginThrottled(portal: LoginPortal, ip: string | null, email: string): Promise<{ blocked: boolean; retryAfterSeconds: number }> {
  const state = await peekRateLimit({ key: loginThrottleKey(portal, ip, email) });
  return { blocked: state.count >= LOGIN_FAILURE_LIMIT, retryAfterSeconds: state.retryAfterSeconds };
}

export async function recordLoginFailure(portal: LoginPortal, ip: string | null, email: string): Promise<void> {
  await consumeRateLimit({ key: loginThrottleKey(portal, ip, email), limit: LOGIN_FAILURE_LIMIT, windowSeconds: LOGIN_FAILURE_WINDOW_SECONDS });
}
