import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { purchaseOrderDeliveryPreview } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { purchaseOrderActor } from "@/lib/materials/api";
import { failureResponse, internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";

const querySchema = z.object({ projectId: z.string().regex(/^[a-f\d]{24}$/i).optional() });

/**
 * Client report 27 Dec 2026 UX-20: GET /api/purchase-orders/delivery-preview?projectId= (purchaseOrders:create): the
 * depot address and, with a project, the site address and its site lead, for the creation window. A project the caller
 * cannot reach → 404. No money.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = querySchema.safeParse({ projectId: request.nextUrl.searchParams.get("projectId") || undefined });
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await purchaseOrderDeliveryPreview({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), projectId: parsed.data.projectId ?? null });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/purchase-orders/delivery-preview", error);
  }
}
