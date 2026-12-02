import { NextRequest, NextResponse } from "next/server";

import { resetTenderRow } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { resetTenderRowSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/tenders/[id]/reset-row (tenders:edit): restores one source row from the extraction snapshot. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = resetTenderRowSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await resetTenderRow({ companyId: auth.companyObjectId, id, userId: auth.user.id, rowId: parsed.data.rowId, ipAddress: getClientIp(request) });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, tender: toTenderView(result.data) });
  } catch (error) {
    return internalError("POST /api/tenders/[id]/reset-row", error);
  }
}
