import { createHash, timingSafeEqual } from "node:crypto";

/**
 * M10 security review (A08): constant-time comparison of a shared secret (CRON_SECRET, ingest secrets).
 * Both sides are hashed first so the comparison never leaks the secret's length. An empty expected secret is never
 * accepted (the route is then closed, as before).
 */
export function safeEqualSecret(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!expected) return false;
  const a = createHash("sha256").update(String(provided ?? ""), "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b) && String(provided ?? "") === expected;
}
