import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { listModuleRequests } from "@/db/repository/company-modules";
import { buildValidationError } from "@/utils/api/validation";
import { moduleRequestsQuerySchema } from "@/validators/company-modules.schema";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * GET /api/admin/module-requests (admin): module requests of every company, newest first (?companyId, ?moduleKey,
 * ?page, ?limit). Source: AuditLog "module_requested" entries (M09-D13). M11 turns a request into the Stripe add-on
 * checkout.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = moduleRequestsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listModuleRequests(parsed.data);
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    console.error("[GET /api/admin/module-requests]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
