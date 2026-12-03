import { NextRequest } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { runPurchaseOrderTransition } from "@/lib/materials/po-routes";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/purchase-orders/[id]/submit (purchaseOrders:edit): draft → pending_approval; the caller becomes the
 * submitter and the purchaseOrders:manage holders (except them) get "po_pending_approval". Other status → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    return await runPurchaseOrderTransition(request, auth, id, { action: "submit", reason: false });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/submit", error);
  }
}
