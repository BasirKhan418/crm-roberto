import { NextRequest, NextResponse } from "next/server";

import { getTender, softDeleteTender } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError } from "@/lib/projects/http";
import { tenderNotFound, toTenderView } from "@/lib/tenders/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/tenders/[id] (tenders:view, feature construction): the tender with its rows. Another company's → 404. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const tender = await getTender({ companyId: auth.companyObjectId, id });
    if (!tender) return tenderNotFound();
    return NextResponse.json({ success: true, tender: toTenderView(tender) });
  } catch (error) {
    return internalError("GET /api/tenders/[id]", error);
  }
}

/** DELETE /api/tenders/[id] (tenders:delete): soft delete; a validated tender → 409. The original file is kept. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "delete", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteTender({ companyId: auth.companyObjectId, id, userId: auth.user.id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/tenders/[id]", error);
  }
}
