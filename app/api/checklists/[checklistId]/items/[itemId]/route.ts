import { NextRequest, NextResponse } from "next/server";

import { updateChecklistItem } from "@/db/repository/checklist";
import { checklistActorOf, checklistFailure } from "@/lib/checklists/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { updateChecklistItemSchema } from "@/validators/checklist.schema";

type RouteParams = { params: Promise<{ checklistId: string; itemId: string }> };

/**
 * PATCH /api/checklists/[checklistId]/items/[itemId] {confirmed?, note?, photo?, photoMediaId?} (checklists:edit,
 * feature construction). Only people assigned to the project that day, its supervisor or checklists:manage → else 403.
 * confirmedBy / confirmedAt are set by the server; a completed checklist → 409. Audited per change.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = updateChecklistItemSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { checklistId, itemId } = await params;
    const result = await updateChecklistItem({ companyId: auth.companyObjectId, actor: checklistActorOf(auth), checklistId, itemId, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return checklistFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/checklists/[checklistId]/items/[itemId]", error);
  }
}
