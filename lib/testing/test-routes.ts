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
