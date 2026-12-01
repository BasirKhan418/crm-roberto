import { NextRequest, NextResponse } from "next/server";

import { requeueFailedTender } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError } from "@/lib/projects/http";
import { scheduleTenderExtraction } from "@/lib/tenders/schedule";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/tenders/[id]/retry (tenders:edit): a failed extraction is queued again (409 otherwise). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await requeueFailedTender({ companyId: auth.companyObjectId, id, userId: auth.user.id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    const queued = await scheduleTenderExtraction({ companyId: auth.companyId, tenderId: id, attempt: (result.data.extraction?.attempts ?? 0) + 1 });
    return NextResponse.json({ success: true, tender: { id, status: queued ? "queued" : "failed" } }, { status: 202 });
  } catch (error) {
    return internalError("POST /api/tenders/[id]/retry", error);
  }
}
