import { NextRequest, NextResponse } from "next/server";

import { updateWorkItem } from "@/db/repository/work-item";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { serializeWorkItem } from "@/lib/projects/serialize-work-item";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateWorkItemSchema } from "@/validators/work-item.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PATCH /api/work-items/[id] (projects:edit, feature construction): instructions, status, description. The unit
 * price and VAT rate are written only with projectFinancials:view AND projects:manage, otherwise dropped (M03-D66).
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateWorkItemSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await canViewProjectFinancials(auth);
    const result = await updateWorkItem({
      companyId: auth.companyObjectId,
      access: projectAccessOf(auth),
      id,
      userId: auth.user.id,
      input: parsed.data,
      canWriteFinancials: canView && auth.permissions.canManage,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: serializeWorkItem(result.data, canView) });
  } catch (error) {
    return internalError("PATCH /api/work-items/[id]", error);
  }
}
