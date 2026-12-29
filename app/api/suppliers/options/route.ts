import { NextRequest, NextResponse } from "next/server";

import { listRecordOptions, recordOptionsQuery } from "@/db/repository/record-options";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/** GET /api/suppliers/options (suppliers:view): suppliers for a searchable selector (?search=, ?id=, ?limit=). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "view" });
    if (!auth.success) return auth.response;
    const page = await listRecordOptions({ scope: auth.tenant, kind: "supplier", ...recordOptionsQuery(request.nextUrl.searchParams) });
    return NextResponse.json({ success: true, ...page });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching suppliers") }, { status: 500 });
  }
}
