import { NextRequest, NextResponse } from "next/server";

import { deleteCredential, updateCredential } from "@/db/repository/hr-records";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { credentialSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string; credentialId: string }> };

/** PUT /api/hr/employees/[id]/credentials/[credentialId] (hr:edit): replaces a qualification, a training or a driving licence. Audited. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id, credentialId } = await params;
    const parsed = credentialSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateCredential({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, credentialId, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/employees/[id]/credentials/[credentialId]", error);
  }
}

/** DELETE /api/hr/employees/[id]/credentials/[credentialId] (hr:delete). Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("delete");
    if (!auth.success) return auth.response;
    const { id, credentialId } = await params;
    const result = await deleteCredential({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, credentialId);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/employees/[id]/credentials/[credentialId]", error);
  }
}
