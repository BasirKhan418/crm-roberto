import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { approveRegistration } from "@/db/repository/registration";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/admin/registrations/[id]/approve (Super Admin): creates the workspace on the free trial, emails the owner. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    const { id } = await params;
    const result = await approveRegistration({ id, adminId: session.admin.sub, ip: getClientIp(request) });
    if (!result.success) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    console.error("[POST /api/admin/registrations/[id]/approve]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
