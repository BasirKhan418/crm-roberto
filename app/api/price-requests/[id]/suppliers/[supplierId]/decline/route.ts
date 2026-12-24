import { NextRequest, NextResponse } from "next/server";

import { declineOffer } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { declineOfferSchema } from "@/validators/price-request.schema";

type RouteParams = { params: Promise<{ id: string; supplierId: string }> };

/** Client spec 21 Dec 2026 §5.3: POST {sendEmail?} — decline this supplier's offer, with the short e-mail by default (purchaseOrders:edit). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, supplierId } = await params;
    const parsed = declineOfferSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await declineOffer({ companyId: auth.companyObjectId, id, supplierId, actorId: auth.user.id, input: parsed.data, withPrices: await costVisible(auth), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.request, emailFailed: result.data.emailFailed });
  } catch (error) {
    return internalError("POST /api/price-requests/[id]/suppliers/[supplierId]/decline", error);
  }
}
