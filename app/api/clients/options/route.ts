import { NextRequest, NextResponse } from "next/server";

import { listRecordOptions, recordOptionsQuery } from "@/db/repository/record-options";
import { isClientRole } from "@/lib/clients/roles";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/** GET /api/clients/options (clients:view): contacts for a searchable selector (?search=, ?role=, ?id=, ?limit=). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const params = request.nextUrl.searchParams;
    const role = params.get("role");
    const page = await listRecordOptions({ scope: auth.tenant, kind: "client", role: isClientRole(role) ? role : undefined, ...recordOptionsQuery(params) });
    return NextResponse.json({ success: true, ...page });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching clients") }, { status: 500 });
  }
}
