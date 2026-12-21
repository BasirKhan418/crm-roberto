import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { saveTenderZones } from "@/lib/tenders/answer";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { buildValidationError } from "@/utils/api/validation";
import { tenderZonesSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PUT /api/tenders/[id]/zones (tenders:edit, feature construction) — client spec 21 Dec 2026 §2.4: the whole list of
 * the places where values are written on the original (moved, resized, added, removed). Does not touch the rows.
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = tenderZonesSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveTenderZones({ companyId: auth.companyObjectId, id, actorId: auth.user.id, zones: parsed.data.zones });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, tender: toTenderView(result.data) });
  } catch (error) {
    return internalError("PUT /api/tenders/[id]/zones", error);
  }
}
