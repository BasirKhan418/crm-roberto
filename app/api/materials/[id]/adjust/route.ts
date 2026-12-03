import { NextRequest, NextResponse } from "next/server";

import { adjustStock } from "@/db/repository/material";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { adjustStockSchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/materials/[id]/adjust {quantity (±, 3 decimals), reason} (materials:manage): inventory correction through
 * the ledger. Below 0 or below the reserved stock → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = adjustStockSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await adjustStock({ companyId: auth.companyObjectId, scope: auth.tenant, actorId: auth.user.id, id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, [], await costVisible(auth)) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/materials/[id]/adjust", error);
  }
}
