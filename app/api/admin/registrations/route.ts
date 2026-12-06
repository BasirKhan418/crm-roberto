import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { listRegistrations } from "@/db/repository/registration";
import { createI18nKey } from "@/lib/i18n/messages";

/** GET /api/admin/registrations?status=&page= (Super Admin): public sign-ups, newest first. */
export async function GET(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    const params = request.nextUrl.searchParams;
    const page = Number.parseInt(params.get("page") ?? "1", 10);
    return NextResponse.json({ success: true, ...(await listRegistrations({ status: params.get("status"), page: Number.isFinite(page) ? page : 1 })) });
  } catch (error) {
    console.error("[GET /api/admin/registrations]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
