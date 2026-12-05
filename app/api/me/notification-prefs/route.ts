import { NextRequest, NextResponse } from "next/server";

import { getNotificationPrefs, updateNotificationPrefs } from "@/db/repository/push-subscription";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { notificationPrefsSchema } from "@/validators/push.schema";
import { createI18nKey } from "@/lib/i18n/messages";

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("serverMessages.userNotFound") }, { status: 404 });

/** GET /api/me/notification-prefs (company-self): {prefs: {push, email, sms, phone}} of the caller. */
export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const prefs = await getNotificationPrefs(auth.companyObjectId, auth.user.id);
    if (!prefs) return notFound();
    return NextResponse.json({ success: true, prefs });
  } catch (error) {
    return internalError("GET /api/me/notification-prefs", error);
  }
}

/**
 * PATCH /api/me/notification-prefs {push?, email?, sms?, phone?} (company-self): the caller's reminder channels and
 * E.164 phone (optional SMS). Only the caller's own record is written.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const parsed = notificationPrefsSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const prefs = await updateNotificationPrefs({ companyId: auth.companyObjectId, userId: auth.user.id, input: parsed.data });
    if (!prefs) return notFound();
    return NextResponse.json({ success: true, prefs });
  } catch (error) {
    return internalError("PATCH /api/me/notification-prefs", error);
  }
}
