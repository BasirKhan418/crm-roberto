import { NextRequest, NextResponse } from "next/server";

import { listMemberships, listPendingInvitations } from "@/db/repository/accounts";
import { createI18nKey } from "@/lib/i18n/messages";
import { getSessionAccount } from "@/lib/session";

/**
 * GET /api/workspaces?portal=crm|accountant (own session): the companies of the signed-in account, and only those,
 * plus the invitations waiting for it (joined with POST /api/workspaces/join).
 * `portal` is the side asking (which cookie to read); the list covers both sides.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getSessionAccount(request.nextUrl.searchParams.get("portal") === "accountant" ? "accountant" : "crm");
    if (!session) return NextResponse.json({ success: false, message: createI18nKey("auth.sessionExpired") }, { status: 401 });
    const [memberships, invitations] = await Promise.all([listMemberships(session.email), listPendingInvitations(session.email)]);
    const items = memberships
      .filter((membership) => membership.company && membership.companyId)
      .map((membership) => ({
        companyId: membership.companyId,
        name: membership.company?.name ?? "",
        logoUrl: membership.company?.logoUrl ?? null,
        role: membership.role,
        portal: membership.portal,
        active: membership.company?.active === true,
        current: membership.userId === session.userId,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json(
      {
        success: true,
        items,
        invitations: invitations.map((invitation) => ({
          id: invitation.id,
          companyId: invitation.companyId,
          name: invitation.companyName,
          logoUrl: invitation.logoUrl,
          role: invitation.role,
          portal: invitation.portal,
          invitedBy: invitation.invitedBy,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/workspaces failed", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
