import { NextRequest, NextResponse } from "next/server";

import { getPriceRequest, priceRequestDelivery } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible } from "@/lib/materials/api";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/** Client spec 21 Dec 2026 §5.3: GET one price request with its supplier cards and badges (purchaseOrders:view). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const withPrices = await costVisible(auth);
    const item = await getPriceRequest({ companyId: auth.companyObjectId, id, withPrices });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("purchasing.request.notFound") }, { status: 404 });
    // Client report 24 Dec 2026 P2-22: an offer can still be accepted → where its order would be delivered.
    const delivery = item.status === "sent" ? await priceRequestDelivery({ companyId: auth.companyObjectId, scope: auth.tenant, actorId: auth.user.id, request: item }) : null;
    return NextResponse.json({ success: true, item, withPrices, delivery });
  } catch (error) {
    return internalError("GET /api/price-requests/[id]", error);
  }
}
