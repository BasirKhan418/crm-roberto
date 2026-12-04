import type { NextRequest } from "next/server";

import { testOverrideEnv } from "@/lib/testing/test-routes";

/**
 * M10/B4: "now" of an admin export request. Test-only override (like M08's `asOf`, 01-TESTING-STRATEGY §5): the
 * `x-test-now` header (ISO date) is honoured ONLY when testOverrideEnv() === "test" (ENABLE_TEST_ROUTES=1 / NODE_ENV
 * test), so the API suite can check expiry without waiting 7 days. Ignored everywhere else.
 */
export function exportRequestNow(request: NextRequest): Date {
  if (testOverrideEnv() !== "test") return new Date();
  const raw = request.headers.get("x-test-now");
  if (!raw) return new Date();
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
