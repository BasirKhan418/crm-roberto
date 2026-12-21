import { NextRequest, NextResponse } from "next/server";

import { internalError } from "@/lib/projects/http";
import { listOpenOrdersForReceipt } from "@/lib/purchasing/goods-receipt";
import { authorizeGoodsReceipt } from "@/lib/purchasing/receipt-access";

/**
 * Client spec 21 Dec 2026 §5.5: GET /api/purchase-orders/open-for-receipt?projectId= — the open orders (Commandé /
 * Livré partiellement) the caller may receive, for the « Réception de marchandises » picker. No money.
 */
export async function GET(request: NextRequest) {
  try {
    const access = await authorizeGoodsReceipt();
    if (!access.ok) return access.response;
    const items = await listOpenOrdersForReceipt({ companyId: access.auth.companyObjectId, actor: access.actor, projectId: request.nextUrl.searchParams.get("projectId"), siteOnly: access.siteOnly });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/purchase-orders/open-for-receipt", error);
  }
}
