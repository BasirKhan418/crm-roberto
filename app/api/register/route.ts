import { NextRequest, NextResponse } from "next/server";

import { startRegistration } from "@/db/repository/registration";
import { resolveLocaleFromRequest } from "@/lib/i18n/locale";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { registerSchema } from "@/validators/registration.schema";

import { registrationFailure, registrationRateLimit } from "./_shared";

/**
 * POST /api/register (public): self-service sign-up of a new company (free trial). Stores the request and emails a
 * 6-digit code; answers an opaque token the browser sends back with the code (/api/register/verify).
 * 403 when public registration is closed; 409 email already used / waiting for approval; 429 rate limited.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const limited = await registrationRateLimit("start", ip, 10, 3600);
    if (limited) return limited;
    const parsed = registerSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const locale = resolveLocaleFromRequest(request, { rawLocale: parsed.data.locale ?? null });
    const result = await startRegistration(parsed.data, { ip, userAgent: request.headers.get("user-agent"), locale });
    if (!result.success) return registrationFailure(result);
    return NextResponse.json({ success: true, token: result.data.token, email: result.data.email, mode: result.data.mode }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[POST /api/register]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
