import { NextRequest, NextResponse } from "next/server";

import { readOfferFile } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible, forbidden } from "@/lib/materials/api";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; supplierId: string }> };

/**
 * Client spec 21 Dec 2026 §5.3: POST multipart {file} — the supplier's offer PDF (or scan / photo) dropped on its card.
 * The file stays attached to the card; the answer is a PROPOSAL (unit prices, total, delivery, validity) for the user
 * to check and correct before PUT …/offer. purchaseOrders:edit + material cost right.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    if (!(await costVisible(auth))) return forbidden();
    const { id, supplierId } = await params;
    let file: File | null = null;
    try {
      const value = (await request.formData()).get("file");
      file = value instanceof File && value.size > 0 ? value : null;
    } catch {
      file = null;
    }
    if (!file) return NextResponse.json({ success: false, message: createI18nKey("purchasing.offer.fileRequired"), field: "file" }, { status: 400 });
    const result = await readOfferFile({ companyId: auth.companyObjectId, id, supplierId, actorId: auth.user.id, file });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, proposal: result.data.proposal, item: result.data.request });
  } catch (error) {
    return internalError("POST /api/price-requests/[id]/suppliers/[supplierId]/offer/read", error);
  }
}
