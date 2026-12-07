import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { joinPendingInvitation } from "@/db/repository/auth";
import { createConnectionLog } from "@/db/repository/connection-log";
import { createI18nKey } from "@/lib/i18n/messages";
import { getSessionAccount, PORTAL_HOME, startSession } from "@/lib/session";
import { getClientIp } from "@/utils/api/request";

const joinSchema = z.object({
  invitationId: z.string().regex(/^[a-f0-9]{24}$/i),
  /** The side asking (which session cookie proves the account). */
  portal: z.enum(["crm", "accountant"]).default("crm"),
});

/**
 * POST /api/workspaces/join { invitationId, portal } (own session): joins an invitation waiting for the signed-in
 * account and opens that company. The session proves the account, so the email link is not needed.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const session = await getSessionAccount(body?.portal === "accountant" ? "accountant" : "crm");
    if (!session) return NextResponse.json({ success: false, message: createI18nKey("auth.sessionExpired") }, { status: 401 });
    const parsed = joinSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ success: false, message: createI18nKey("users.invalidInvitationToken") }, { status: 400 });

    const result = await joinPendingInvitation(session.email, parsed.data.invitationId);
    if (!result.success) return NextResponse.json({ success: false, message: result.message }, { status: result.status ?? 400 });

    await startSession(result.user);
    const portal = result.user.role === "external_accountant" ? "accountant" : "crm";
    void createConnectionLog({
      userId: result.user.id,
      companyId: result.user.companyId,
      role: result.user.role,
      eventType: portal === "accountant" ? "portal_login_success" : "login_success",
      ipAddress: getClientIp(request),
      userAgent: request.headers.get("user-agent"),
    });
    return NextResponse.json({ success: true, message: result.message, data: { redirectTo: PORTAL_HOME[portal] } });
  } catch (error) {
    console.error("POST /api/workspaces/join failed", error);
    return NextResponse.json({ success: false, message: createI18nKey("users.acceptInvitationError") }, { status: 500 });
  }
}
