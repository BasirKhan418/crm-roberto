import { NextRequest, NextResponse } from "next/server";

import { archiveChecklistTemplate, updateChecklistTemplate } from "@/db/repository/checklist";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { updateChecklistTemplateSchema } from "@/validators/checklist.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/checklists/templates/[id] {name?, items?} (checklists:manage, feature construction). Existing checklists keep their copied items. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = updateChecklistTemplateSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const result = await updateChecklistTemplate({ companyId: auth.companyObjectId, actorId: auth.user.id, id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/checklists/templates/[id]", error);
  }
}

/** DELETE /api/checklists/templates/[id] (checklists:manage, feature construction): archives the template. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await archiveChecklistTemplate({ companyId: auth.companyObjectId, actorId: auth.user.id, id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/checklists/templates/[id]", error);
  }
}
