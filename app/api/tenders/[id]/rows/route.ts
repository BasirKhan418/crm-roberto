import { NextRequest, NextResponse } from "next/server";

import { getTender, updateTenderRows } from "@/db/repository/tender";
import { markTenderPricing } from "@/db/repository/tender-response";
import { effectiveResponseStatus } from "@/lib/tenders/response";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateTenderRowsSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PATCH /api/tenders/[id]/rows (tenders:edit, feature construction): the whole ordered row list of a tender in
 * review, with `baseUpdatedAt` (409 when someone saved in between). Level, parents, issues and stats are
 * recomputed by the server.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateTenderRowsSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateTenderRows({
      companyId: auth.companyObjectId,
      id,
      userId: auth.user.id,
      rows: parsed.data.rows,
      baseUpdatedAt: parsed.data.baseUpdatedAt,
      confirmSentChange: parsed.data.confirmSentChange,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return tenderFailureResponse(result);
    // Client spec 21 Dec 2026 §2.1: a received tender is « En chiffrage » as soon as a price is typed.
    if (effectiveResponseStatus(result.data) === "received" && parsed.data.rows.some((row) => typeof row.unitPriceExcludingTax === "number" || row.mention)) {
      await markTenderPricing({ companyId: auth.companyObjectId, tenderId: result.data._id, actorId: auth.user.id });
      const fresh = await getTender({ companyId: auth.companyObjectId, id });
      if (fresh) return NextResponse.json({ success: true, tender: toTenderView(fresh) });
    }
    return NextResponse.json({ success: true, tender: toTenderView(result.data) });
  } catch (error) {
    return internalError("PATCH /api/tenders/[id]/rows", error);
  }
}
