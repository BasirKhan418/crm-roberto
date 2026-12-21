import { NextRequest, NextResponse } from "next/server";

import { createPriceRequest, listPriceRequests } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createPriceRequestSchema, priceRequestListQuerySchema } from "@/validators/price-request.schema";

/**
 * Client spec 21 Dec 2026 §5.3: supplier price requests.
 * GET /api/price-requests?materialId|projectId|status|page|limit (purchaseOrders:view) — offers' prices only with the
 * material cost right. POST (purchaseOrders:create) — creates the request and e-mails it to each supplier.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = priceRequestListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listPriceRequests({ companyId: auth.companyObjectId, query: parsed.data, withPrices: await costVisible(auth) });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return internalError("GET /api/price-requests", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = createPriceRequestSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createPriceRequest({ companyId: auth.companyObjectId, scope: auth.tenant, actorId: auth.user.id, input: parsed.data, withPrices: await costVisible(auth), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.request, failed: result.data.failed }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/price-requests", error);
  }
}
