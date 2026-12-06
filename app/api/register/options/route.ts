import { NextRequest, NextResponse } from "next/server";

import { listPublicTemplates } from "@/db/repository/industry-templates";
import { registrationOptions } from "@/db/repository/registration";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";

import { registrationRateLimit } from "../_shared";

/** GET /api/register/options (public): registration mode, trial length and the published industries (names only). */
export async function GET(request: NextRequest) {
  try {
    const limited = await registrationRateLimit("options", getClientIp(request), 120, 600);
    if (limited) return limited;
    const [options, industries] = await Promise.all([registrationOptions(), listPublicTemplates()]);
    return NextResponse.json({ success: true, ...options, industries }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[GET /api/register/options]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
