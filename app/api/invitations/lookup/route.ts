import { NextRequest, NextResponse } from "next/server";

import { getInvitationByToken } from "@/db/repository/company";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { getSessionAccount } from "@/lib/session";
import { buildValidationError } from "@/utils/api/validation";
import { invitationLookupSchema } from "@/validators/invitation.schema";

export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get("token");
    const validation = invitationLookupSchema.safeParse({ token });

    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    const result = await getInvitationByToken(validation.data.token);
    if (!result.success || !result.invitation) return NextResponse.json(result, { status: 400 });
    // Already signed in with the invited email: one click joins the company. Signed in as someone else (this browser's
    // own session): the page says that joining switches it to the invited email.
    const sessions = await Promise.all([getSessionAccount("crm"), getSessionAccount("accountant")]);
    const signedIn = sessions.some((session) => session?.email === result.invitation?.email);
    const signedInAs = signedIn ? null : (sessions.find((session) => session)?.email ?? null);
    return NextResponse.json({ ...result, invitation: { ...result.invitation, signedIn, signedInAs } });
  } catch (error) {
    console.error("GET /api/invitations/lookup failed", error);
    return NextResponse.json(
      { success: false, message: i18nKey("users.lookupInvitationError") },
      { status: 500 }
    );
  }
}
