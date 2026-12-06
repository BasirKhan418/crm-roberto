import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { lookupAccounts } from "@/db/repository/account-recovery";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * GET /api/admin/accounts?q= (Super Admin): every account whose email, former (released) email or name contains `q`,
 * with its company (deleted ones included), status and workspace state, plus the public registrations for it.
 */
export async function GET(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    const q = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 200);
    if (q.length < 3) {
      return NextResponse.json({ success: false, message: createI18nKey("accountRecovery.errors.queryTooShort") }, { status: 400 });
    }
    return NextResponse.json({ success: true, ...(await lookupAccounts(q)) });
  } catch (error) {
    console.error("[GET /api/admin/accounts]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
