import { NextRequest, NextResponse } from "next/server";

import { saveOffer } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, forbidden } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { offerSchema } from "@/validators/price-request.schema";

type RouteParams = { params: Promise<{ id: string; supplierId: string }> };

/**
 * Client spec 21 Dec 2026 §5.3: PUT the supplier's offer as checked by the user (read from its PDF, or typed in after a
 * phone call): unit price per line, total, delivery date, validity (purchaseOrders:edit + the material cost right).
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    // Typing prices needs the right to see them (M03-D66 write gate).
    if (!(await costVisible(auth))) return forbidden();
    const { id, supplierId } = await params;
    const parsed = offerSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveOffer({ companyId: auth.companyObjectId, id, supplierId, actorId: auth.user.id, input: parsed.data, withPrices: true, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/price-requests/[id]/suppliers/[supplierId]/offer", error);
  }
}
