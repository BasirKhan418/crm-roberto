import argon2 from "argon2";
import { NextRequest, NextResponse } from "next/server";

import { touchMembership } from "@/db/repository/accounts";
import { acceptCompanyInvitation } from "@/db/repository/company";
import { checkAcceptUserLimit, userLimitResponse } from "@/db/repository/user-limit";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { getSessionAccount, PORTAL_HOME, startSession } from "@/lib/session";
import { buildValidationError } from "@/utils/api/validation";
import { acceptInvitationSchema } from "@/validators/invitation.schema";

/**
 * POST /api/invitations/accept { token, name?, password?, confirmPassword? } (public token).
 * First company: name + new password. Existing login: already signed in as the invited email, or its password;
 * otherwise 401 { passwordRequired: true }. The company joined is opened (session cookie).
 */
export async function POST(request: NextRequest) {
  try {
    const validation = acceptInvitationSchema.safeParse(await request.json().catch(() => null));
    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }
    const { token, name, password, confirmPassword } = validation.data;

    // M09/B2: the plan user limit is checked again on accept (another seat may have been taken meanwhile) → 409.
    const seat = await checkAcceptUserLimit(token);
    if (!seat.allowed) return userLimitResponse(seat);

    const sessions = await Promise.all([getSessionAccount("crm"), getSessionAccount("accountant")]);
    const result = await acceptCompanyInvitation({
      token,
      name,
      password,
      // Only a confirmed password can become a new one (the sign-in form of an existing account has a single field).
      passwordHash: password && confirmPassword === password ? await argon2.hash(`${password}${process.env.PASSWORD_PEPPER || ""}`) : undefined,
      sessionEmails: sessions.flatMap((session) => (session ? [session.email] : [])),
    });

    if (!result.success) {
      const passwordRequired = "passwordRequired" in result && result.passwordRequired === true;
      return NextResponse.json({ success: false, message: result.message, ...(passwordRequired ? { passwordRequired } : {}) }, { status: passwordRequired ? 401 : 400 });
    }

    await startSession(result.user);
    await touchMembership({ userId: result.user.id, email: result.user.email });

    return NextResponse.json({
      success: true,
      message: result.message,
      data: {
        isOnboardingComplete: result.user.isOnboardingComplete,
        redirectTo: PORTAL_HOME[result.user.role === "external_accountant" ? "accountant" : "crm"],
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
