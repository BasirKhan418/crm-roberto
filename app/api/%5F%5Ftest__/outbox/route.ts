import { NextResponse } from "next/server";

import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { areTestRoutesEnabled, testRouteNotFound } from "@/lib/testing/test-routes";

export const dynamic = "force-dynamic";

// Test-only: inspect / clear the in-memory email outbox (EMAIL_TRANSPORT=memory).
export async function GET() {
  if (!areTestRoutesEnabled()) return testRouteNotFound();
  return NextResponse.json({ success: true, items: getOutbox() });
}

export async function DELETE() {
  if (!areTestRoutesEnabled()) return testRouteNotFound();
  clearOutbox();
  return NextResponse.json({ success: true });
}
