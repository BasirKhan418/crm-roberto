import { NextRequest } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { runPurchaseOrderTransition } from "@/lib/materials/po-routes";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/purchase-orders/[id]/approve (purchaseOrders:manage): pending_approval → approved. The user who submitted
 * the order may not approve it (403 purchaseOrders.approverIsRequester) unless they are an administrator. Other
 * status → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    return await runPurchaseOrderTransition(request, auth, id, { action: "approve", reason: false });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/approve", error);
  }
}
