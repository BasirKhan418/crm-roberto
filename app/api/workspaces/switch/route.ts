import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { listMemberships, touchMembership } from "@/db/repository/accounts";
import { createConnectionLog } from "@/db/repository/connection-log";
import { createI18nKey } from "@/lib/i18n/messages";
import { getSessionAccount, memberOf, PORTAL_HOME, startSession } from "@/lib/session";
import { getClientIp } from "@/utils/api/request";

const switchSchema = z.object({ companyId: z.string().regex(/^[a-f0-9]{24}$/i), portal: z.enum(["crm", "accountant"]).default("crm") });

/**
 * POST /api/workspaces/switch { companyId, portal } (own session): opens another company of the same account without
 * signing out. A company the account is not (or no longer) a member of → 404, like one that does not exist.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const session = await getSessionAccount(body?.portal === "accountant" ? "accountant" : "crm");
    if (!session) return NextResponse.json({ success: false, message: createI18nKey("auth.sessionExpired") }, { status: 401 });
    const parsed = switchSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ success: false, message: createI18nKey("workspaces.errors.notMember") }, { status: 400 });

    const membership = (await listMemberships(session.email)).find((item) => item.companyId === parsed.data.companyId.toLowerCase() && item.company);
    if (!membership) return NextResponse.json({ success: false, message: createI18nKey("workspaces.errors.notMember") }, { status: 404 });
    if (!membership.company?.active) return NextResponse.json({ success: false, message: createI18nKey("workspaces.errors.companySuspended") }, { status: 403 });

    await startSession(memberOf(membership));
    await touchMembership(membership);
    void createConnectionLog({
      userId: membership.userId,
      companyId: membership.companyId,
      role: membership.role,
      eventType: membership.portal === "accountant" ? "portal_login_success" : "login_success",
      ipAddress: getClientIp(request),
      userAgent: request.headers.get("user-agent"),
    });
    return NextResponse.json({ success: true, data: { redirectTo: PORTAL_HOME[membership.portal] } });
  } catch (error) {
    console.error("POST /api/workspaces/switch failed", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
