/**
 * Secure flag of the session cookies (M04/pre, first Linux CI run). In production the cookies are Secure, except
 * when the request is served on a loopback host (localhost, 127.0.0.1, [::1]): that is the test server of the
 * Playwright suite (next start on http://localhost:3100), and Linux WebKit drops Secure cookies over plain HTTP
 * there (Chromium and macOS WebKit treat localhost as a secure context). A loopback connection never leaves the
 * machine, so nothing is weakened for real users.
 */
import { headers } from "next/headers";

export function isLoopbackHost(host: string | null | undefined): boolean {
  const value = String(host ?? "").trim().toLowerCase();
  const bracketed = /^\[([^\]]*)\](?::\d+)?$/.exec(value);
  // "[::1]:3100" → "::1"; a bare IPv6 ("::1") has no port; "localhost:3100" → "localhost".
  const hostname = bracketed ? bracketed[1] : (value.match(/:/g) ?? []).length > 1 ? value : value.replace(/:\d+$/, "");
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname.endsWith(".localhost");
}

export function secureCookieFor(host: string | null | undefined, nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv === "production" && !isLoopbackHost(host);
}

/** Secure flag for a cookie set in the current route handler. */
export async function shouldUseSecureCookies(): Promise<boolean> {
  return secureCookieFor((await headers()).get("host"));
}
