import { NextRequest } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { runPurchaseOrderTransition } from "@/lib/materials/po-routes";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/purchase-orders/[id]/cancel {reason} (purchaseOrders:edit): draft / pending_approval / approved, or sent
 * without any delivery → cancelled (the number stays used); outstanding quantities leave the requirements' orderedQty.
 * With a delivery → 409 purchaseOrders.hasReceipts (use close-short).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    return await runPurchaseOrderTransition(request, auth, id, { action: "cancel", reason: true });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/cancel", error);
  }
}
