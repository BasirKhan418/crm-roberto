import { NextResponse } from "next/server";

import { getTrialSummary } from "@/db/repository/trial";
import { currentPlanKey, lastSubscriptionRequest, listPublicPlans } from "@/db/repository/subscription-requests";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * GET /api/trial (company-self): the company's free-trial state (phase, end date, days left, quota usage, blocked
 * features), its current plan, the public plans it can subscribe to and its last subscription request. Works while
 * the trial is expired (read-only workspace) so the company can always reach "Subscribe".
 */
export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const [trial, plans, current, lastRequest] = await Promise.all([
      getTrialSummary(auth.companyObjectId),
      listPublicPlans(),
      currentPlanKey(auth.companyObjectId),
      lastSubscriptionRequest(auth.companyObjectId),
    ]);
    return NextResponse.json({ success: true, trial, plans, current, lastRequest }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[GET /api/trial]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
