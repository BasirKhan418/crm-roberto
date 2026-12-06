import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { verifyRegistration } from "@/db/repository/registration";
import { SESSION_COOKIE_SAME_SITE, shouldUseSecureCookies } from "@/lib/auth-cookie";
import { signAuthToken } from "@/lib/auth-session";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { verifyRegistrationSchema } from "@/validators/registration.schema";

import { registrationFailure, registrationRateLimit } from "../_shared";

/**
 * POST /api/register/verify { token, code } (public): checks the emailed code. Automatic mode: the workspace is created
 * on the free trial and the owner is signed in (redirect to /onboarding). Approval mode: { status: "pending_approval" }.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const limited = await registrationRateLimit("verify", ip, 30, 900);
    if (limited) return limited;
    const parsed = verifyRegistrationSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await verifyRegistration({ token: parsed.data.token, code: parsed.data.code, ip });
    if (!result.success) return registrationFailure(result);
    if (result.data.status === "pending_approval") {
      return NextResponse.json({ success: true, status: "pending_approval", message: createI18nKey("registration.pendingApproval") });
    }
    const token = signAuthToken(result.data.user);
    const cookieStore = await cookies();
    cookieStore.set("token", token, { httpOnly: true, secure: await shouldUseSecureCookies(), sameSite: SESSION_COOKIE_SAME_SITE, maxAge: 7 * 24 * 60 * 60, path: "/" });
    return NextResponse.json({ success: true, status: "approved", message: createI18nKey("registration.created"), data: { redirectTo: "/onboarding" } });
  } catch (error) {
    console.error("[POST /api/register/verify]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
