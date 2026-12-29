import { NextRequest, NextResponse } from "next/server";

import { deleteHrDocument, updateHrDocument } from "@/db/repository/hr-documents";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { hrDocumentUpdateSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string; documentId: string }> };

/** PATCH /api/hr/employees/[id]/documents/[documentId] (hr:edit): name, category, confidential, shown to the employee. Audited. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id, documentId } = await params;
    const parsed = hrDocumentUpdateSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateHrDocument({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, documentId, parsed.data, { confidential: auth.confidential.edit });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/hr/employees/[id]/documents/[documentId]", error);
  }
}

/** DELETE /api/hr/employees/[id]/documents/[documentId] (hr:delete). Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("delete");
    if (!auth.success) return auth.response;
    const { id, documentId } = await params;
    const result = await deleteHrDocument({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, documentId, { confidential: auth.confidential.edit });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/employees/[id]/documents/[documentId]", error);
  }
}
