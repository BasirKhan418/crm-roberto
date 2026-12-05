import { NextRequest, NextResponse } from "next/server";

import { deletePushSubscription, upsertPushSubscription } from "@/db/repository/push-subscription";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "@/validators/push.schema";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * POST /api/push/subscribe {endpoint, keys: {p256dh, auth}} (company-self): stores the caller's browser subscription
 * (upsert by endpoint, M05-D19). The endpoint must be https on an allow-listed push service. 201 created, 200 updated.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const parsed = pushSubscribeSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await upsertPushSubscription({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      input: parsed.data,
      userAgent: request.headers.get("user-agent") ?? "",
    });
    return NextResponse.json({ success: true, created: result.created }, { status: result.created ? 201 : 200 });
  } catch (error) {
    return internalError("POST /api/push/subscribe", error);
  }
}

/** DELETE /api/push/subscribe {endpoint} (company-self): removes the caller's subscription; anyone else's → 404. */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const parsed = pushUnsubscribeSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const deleted = await deletePushSubscription({ companyId: auth.companyObjectId, userId: auth.user.id, endpoint: parsed.data.endpoint });
    if (!deleted) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.subscriptionNotFound") }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("DELETE /api/push/subscribe", error);
  }
}
