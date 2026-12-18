import { NextRequest, NextResponse } from "next/server";

import { deleteDecision, updateDecision } from "@/db/repository/decision";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateDecisionSchema } from "@/validators/document.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string; decisionId: string }> };

/** PATCH /api/projects/[id]/decisions/[decisionId] (projects:edit): the author, within 24 h (else 403). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id, decisionId } = await params;
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const parsed = updateDecisionSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateDecision({
      companyId: auth.companyObjectId,
      access: projectAccessOf(auth),
      projectId: id,
      decisionId,
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/decisions/[decisionId]", error);
  }
}

/** DELETE /api/projects/[id]/decisions/[decisionId] (projects:edit): author within 24 h, or administrator (audited). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id, decisionId } = await params;
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const result = await deleteDecision({ companyId: auth.companyObjectId, access: projectAccessOf(auth), projectId: id, decisionId, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/decisions/[decisionId]", error);
  }
}
