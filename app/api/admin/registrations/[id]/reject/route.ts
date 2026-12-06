import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { rejectRegistration } from "@/db/repository/registration";
import { createI18nKey } from "@/lib/i18n/messages";
import { readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { rejectRegistrationSchema } from "@/validators/registration.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/admin/registrations/[id]/reject { reason? } (Super Admin): refuses a pending sign-up, emails the prospect. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = rejectRegistrationSchema.safeParse(body.body ?? {});
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const { id } = await params;
    const result = await rejectRegistration({ id, adminId: session.admin.sub, reason: parsed.data.reason, ip: getClientIp(request) });
    if (!result.success) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    console.error("[POST /api/admin/registrations/[id]/reject]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
