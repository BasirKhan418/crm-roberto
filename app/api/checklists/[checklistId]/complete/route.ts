import { NextRequest, NextResponse } from "next/server";

import { completeChecklist } from "@/db/repository/checklist";
import { checklistActorOf, checklistFailure } from "@/lib/checklists/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ checklistId: string }> };

/**
 * POST /api/checklists/[checklistId]/complete (checklists:edit, feature construction): every required item must be
 * confirmed, else 409 { code: "checklist_incomplete", missing: [{itemId, label}] }. Notifies the project supervisor
 * and the checklist managers (checklist_completed). Same people as the item updates; already completed → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { checklistId } = await params;
    const result = await completeChecklist({ companyId: auth.companyObjectId, actor: checklistActorOf(auth), checklistId, featureFlags: auth.company.featureFlags, ipAddress: getClientIp(request) });
    if (!result.success) return checklistFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/checklists/[checklistId]/complete", error);
  }
}
