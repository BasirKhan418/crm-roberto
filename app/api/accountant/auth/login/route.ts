import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { loginAccountantUser } from "@/db/repository/auth";
import { createConnectionLog } from "@/db/repository/connection-log";
import { requireCompanyFeature } from "@/lib/company-features";
import { startSession } from "@/lib/session";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { loginSchema } from "@/validators/auth.schema";

/** POST /api/accountant/auth/login { email, password, joinInvitationId? }: same contract as /api/login. */
export async function POST(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const body = await request.json().catch(() => null);
    const validation = loginSchema.safeParse({ email: body?.email, password: body?.password, joinInvitationId: body?.joinInvitationId });

    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    const result = await loginAccountantUser(validation.data.email, validation.data.password, { joinInvitationId: validation.data.joinInvitationId });

    if (!result.success) {
      cookieStore.delete("accountant-token");
      if (result.invitations) {
        return NextResponse.json({ success: false, message: result.message, invitations: result.invitations }, { status: 409 });
      }
      await createConnectionLog({
        eventType: "portal_login_failed",
        ipAddress: getClientIp(request),
        userAgent: request.headers.get("user-agent"),
      });

      return NextResponse.json({ success: false, message: result.message }, { status: result.status ?? 401 });
    }

    const featureCheck = await requireCompanyFeature(result.user.companyId, "accountantPortal");
    if (!featureCheck.success) {
      cookieStore.delete("accountant-token");
      return NextResponse.json(
        { success: false, message: featureCheck.message },
        { status: featureCheck.status }
      );
    }

    await startSession(result.user);

    await createConnectionLog({
      userId: result.user.id,
      companyId: result.user.companyId,
      role: result.user.role,
      eventType: "portal_login_success",
      ipAddress: getClientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json({
      success: true,
      message: result.message,
      data: {
        redirectTo: "/accountant-portal",
      },
    });
  } catch (error) {
    console.error("POST /api/accountant/auth/login failed", error);
    return NextResponse.json(
      { success: false, message: i18nKey("auth.loginError") },
      { status: 500 }
    );
  }
}
