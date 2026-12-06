import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getPlatformSettings, updatePlatformSettings } from "@/db/repository/platform-settings";
import { createI18nKey } from "@/lib/i18n/messages";
import { readJsonBody } from "@/lib/modules/commercial-http";
import { platformSettingsUpdateSchema } from "@/lib/trial/config";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";

/** GET /api/admin/platform-settings (Super Admin): registration mode + universal trial settings. */
export async function GET() {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    return NextResponse.json({ success: true, item: await getPlatformSettings({ fresh: true }) });
  } catch (error) {
    console.error("[GET /api/admin/platform-settings]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}

/** PATCH /api/admin/platform-settings (Super Admin): partial strict update; syncs the "trial" plan; audited. */
export async function PATCH(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = platformSettingsUpdateSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await updatePlatformSettings(parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    console.error("[PATCH /api/admin/platform-settings]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
