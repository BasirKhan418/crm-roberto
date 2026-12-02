import { NextResponse } from "next/server";

/**
 * Test-only routes (/api/__test__/*) exist only when NODE_ENV === "test" or
 * ENABLE_TEST_ROUTES === "1". In every other case they answer 404, exactly like a missing route.
 */
export function areTestRoutesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "test" || env.ENABLE_TEST_ROUTES === "1";
}

export function testRouteNotFound(): NextResponse {
  return NextResponse.json({ success: false, message: "Not found" }, { status: 404 });
}

/**
 * M05-D39: environment value the test-only overrides (`asOf`, `x-no-cache`, 01-TESTING-STRATEGY §5) compare with "test".
 * The Playwright test server is a production build (NODE_ENV is not "test") started with ENABLE_TEST_ROUTES=1, so
 * the overrides follow the same switch as /api/__test__/*: "test" when test routes are enabled, else NODE_ENV.
 * ENABLE_TEST_ROUTES is never set in a real deployment (docs/deployment/DEPLOYMENT.md).
 */
export function testOverrideEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  return areTestRoutesEnabled(env) ? "test" : env.NODE_ENV;
}
