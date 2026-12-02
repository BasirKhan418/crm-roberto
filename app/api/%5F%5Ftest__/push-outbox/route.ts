import { NextResponse } from "next/server";

import { clearPushOutbox, getPushOutbox } from "@/lib/testing/push-outbox";
import { areTestRoutesEnabled, testRouteNotFound } from "@/lib/testing/test-routes";

export const dynamic = "force-dynamic";

// Test-only (M05-D17): inspect / clear the in-memory push outbox (PUSH_TRANSPORT=memory).
export async function GET() {
  if (!areTestRoutesEnabled()) return testRouteNotFound();
  return NextResponse.json({ success: true, items: getPushOutbox() });
}

export async function DELETE() {
  if (!areTestRoutesEnabled()) return testRouteNotFound();
  clearPushOutbox();
  return NextResponse.json({ success: true });
}
