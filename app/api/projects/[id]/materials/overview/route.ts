import { NextRequest, NextResponse } from "next/server";

import { getMaterialsOverview } from "@/db/repository/material-requirement";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, projectGate } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/materials/overview (materials:view + project access): per requirement the required /
 * reserved / ordered / received / consumed quantities, shortage, status, neededBy, free stock and the delivery risk
 * flags of the open orders serving it. `totals` (money) only for callers who may see material costs (M06-D5).
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const overview = await getMaterialsOverview({ companyId: auth.companyObjectId, projectId: gate.project._id });
    return NextResponse.json({ success: true, item: stripMoney(overview, M06_MONEY_PATHS.materialsOverview, await costVisible(auth)) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/materials/overview", error);
  }
}
