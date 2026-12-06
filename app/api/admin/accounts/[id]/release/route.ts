import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { releaseAccount } from "@/db/repository/account-recovery";
import { createI18nKey } from "@/lib/i18n/messages";
import { emitAccountStatusChanged } from "@/lib/account-status-events";

function clientIp(request: NextRequest): string | null {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
}

/**
 * POST /api/admin/accounts/:id/release (Super Admin): gives back the email of an account that has no live workspace
 * (an empty placeholder company is closed with it). The account row is kept, suspended, for history.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    const { id } = await params;
    const result = await releaseAccount({ userId: id, actor: { adminId: session.admin.sub, ip: clientIp(request), reason: "super_admin" }, allowPlaceholder: true });
    if (!result.success) return NextResponse.json(result, { status: result.status });
    emitAccountStatusChanged({ userId: id, account_status: "suspended", at: Date.now() });
    return NextResponse.json({ success: true, message: createI18nKey("accountRecovery.released"), account: result.data });
  } catch (error) {
    console.error("[POST /api/admin/accounts/:id/release]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
