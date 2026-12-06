import { NextRequest, NextResponse } from "next/server";

import { resendRegistrationCode } from "@/db/repository/registration";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { resendRegistrationSchema } from "@/validators/registration.schema";

import { registrationFailure, registrationRateLimit } from "../_shared";

/** POST /api/register/resend { token } (public): a new code (one per minute, at most 5 per registration). */
export async function POST(request: NextRequest) {
  try {
    const limited = await registrationRateLimit("resend", getClientIp(request), 10, 3600);
    if (limited) return limited;
    const parsed = resendRegistrationSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await resendRegistrationCode(parsed.data.token);
    if (!result.success) return registrationFailure(result);
    return NextResponse.json({ success: true, message: createI18nKey("registration.codeResent") });
  } catch (error) {
    console.error("[POST /api/register/resend]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
