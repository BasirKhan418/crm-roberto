import { SESSION_COOKIE_SAME_SITE, shouldUseSecureCookies } from "@/lib/auth-cookie";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import argon2 from "argon2";

import { acceptCompanyInvitation } from "@/db/repository/company";
import { checkAcceptUserLimit, userLimitResponse } from "@/db/repository/user-limit";
import { signAuthToken } from "@/lib/auth-session";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { buildValidationError } from "@/utils/api/validation";
import { acceptInvitationSchema } from "@/validators/invitation.schema";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const validation = acceptInvitationSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    // M09/B2: the plan user limit is checked again on accept (another seat may have been taken meanwhile) → 409.
    const seat = await checkAcceptUserLimit(validation.data.token);
    if (!seat.allowed) return userLimitResponse(seat);

    const pepper = process.env.PASSWORD_PEPPER || "";
    const passwordHash = await argon2.hash(`${validation.data.password}${pepper}`);

    const result = await acceptCompanyInvitation({
      token: validation.data.token,
      passwordHash,
      name: validation.data.name,
    });

    if (!result.success || !result.user) {
      return NextResponse.json(result, { status: 400 });
    }

    const cookieStore = await cookies();
    const isExternalAccountant = result.user.role === "external_accountant";

    if (isExternalAccountant) {
      const token = signAuthToken({
        _id: result.user._id,
        name: result.user.name,
        email: result.user.email,
        locale: result.user.locale,
        isOnboardingComplete: result.user.isOnboardingComplete,
        isEmailVerified: result.user.isEmailVerified,
        role: result.user.role,
        companyId: result.user.companyId ? String(result.user.companyId) : null,
        kind: "accountant_portal",
      });
      cookieStore.delete("token");
      cookieStore.set("accountant-token", token, {
        httpOnly: true,
        secure: await shouldUseSecureCookies(),
        sameSite: SESSION_COOKIE_SAME_SITE,
        maxAge: 7 * 24 * 60 * 60,
        path: "/",
      });
    } else {
      const token = signAuthToken(result.user);
      cookieStore.set("token", token, {
        httpOnly: true,
        secure: await shouldUseSecureCookies(),
        sameSite: SESSION_COOKIE_SAME_SITE,
        maxAge: 7 * 24 * 60 * 60,
        path: "/",
      });
    }

    return NextResponse.json({
      success: true,
      message: result.message,
      data: {
        isOnboardingComplete: result.user.isOnboardingComplete,
        redirectTo: isExternalAccountant ? "/accountant-portal" : "/dashboard",
      },
    });
  } catch (error) {
    console.error("POST /api/invitations/accept failed", error);
    return NextResponse.json(
      { success: false, message: i18nKey("users.acceptInvitationError") },
      { status: 500 }
    );
  }
}
