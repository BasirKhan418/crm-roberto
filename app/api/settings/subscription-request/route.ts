import { NextRequest, NextResponse } from "next/server";

import { requestSubscription } from "@/db/repository/subscription-requests";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { subscriptionRequestSchema } from "@/validators/registration.schema";

/**
 * POST /api/settings/subscription-request (company-self, administrators only) { planKey, billingCycle, moduleKeys?,
 * message?, phone? }: the subscription request sent to the Super Admins (until online subscription, M11). Allowed
 * while the trial is expired. 403 non-administrator; 404 plan not public; 429 one request per 10 minutes.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    if (auth.user.role !== "administrator") {
      return NextResponse.json({ success: false, message: createI18nKey("subscriptionPage.errors.adminOnly") }, { status: 403 });
    }
    const parsed = subscriptionRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await requestSubscription({
      companyId: auth.companyObjectId,
      user: { id: auth.user.id, name: auth.user.name, email: auth.user.email },
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    return NextResponse.json({ success: true, message: createI18nKey("subscriptionPage.requestSent"), item: result.item }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/settings/subscription-request]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
