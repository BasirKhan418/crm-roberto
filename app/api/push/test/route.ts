import { NextResponse } from "next/server";

import { countActivePushSubscriptions } from "@/db/repository/push-subscription";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { isPushConfigured, sendPushToUser } from "@/lib/push/send";
import { consumeRateLimit } from "@/lib/rate-limit";

const TEST_LIMIT = 10;
const TEST_WINDOW_SECONDS = 600;

/**
 * POST /api/push/test (company-self): sends "Test notification" to every active subscription of the caller, in their
 * language. 200 {sent, failed, reason?}: reason "not_configured" (no VAPID keys), "push_disabled" (the caller turned
 * push off) or "no_subscription". Rate limited to 10 per 10 minutes per user (429).
 */
export async function POST() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const limit = await consumeRateLimit({ key: `push-test:${auth.user.id}`, limit: TEST_LIMIT, windowSeconds: TEST_WINDOW_SECONDS });
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, message: createI18nKey("push.errors.tooManyTests") },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }
    if (!isPushConfigured()) return NextResponse.json({ success: true, sent: 0, failed: 0, reason: "not_configured" });
    if ((await countActivePushSubscriptions(auth.companyObjectId, auth.user.id)) === 0) {
      return NextResponse.json({ success: true, sent: 0, failed: 0, reason: "no_subscription" });
    }
    const result = await sendPushToUser({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      payload: (locale) => ({
        title: translate(locale, "push.test.title"),
        body: translate(locale, "push.test.body"),
        url: "/field",
        tag: "push-test",
      }),
    });
    const reason = result.optedOut > 0 ? "push_disabled" : result.sent === 0 && result.failed === 0 ? "no_subscription" : undefined;
    return NextResponse.json({ success: true, sent: result.sent, failed: result.failed, ...(reason ? { reason } : {}) });
  } catch (error) {
    return internalError("POST /api/push/test", error);
  }
}
