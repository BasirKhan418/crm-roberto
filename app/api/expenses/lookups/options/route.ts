import { NextRequest, NextResponse } from "next/server";

import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import { listRecordOptions, recordOptionsQuery } from "@/db/repository/record-options";
import { loadTenantScope } from "@/lib/company-scope";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { toObjectId } from "@/lib/tenant";

/**
 * GET /api/expenses/lookups/options?kind=supplier|client (expenses:view): the suppliers and clients an expense can name,
 * for people who may not open the contacts themselves (same right as GET /api/expenses/lookups).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeExpenseRoute("view");
    if (!auth.success) return auth.response;
    const companyId = toObjectId(auth.context.user.companyId);
    if (!companyId) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyContextMissing") }, { status: 400 });
    const params = request.nextUrl.searchParams;
    const page = await listRecordOptions({
      scope: await loadTenantScope(String(companyId)),
      kind: params.get("kind") === "client" ? "client" : "supplier",
      formerSuppliers: true,
      ...recordOptionsQuery(params),
    });
    return NextResponse.json({ success: true, ...page });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Failed to load expense lookups") }, { status: 500 });
  }
}
