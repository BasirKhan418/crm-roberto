import { NextRequest, NextResponse } from "next/server";

import { deleteFleetDocument } from "@/db/repository/company-fleet";
import { authorizeFleetManage } from "@/lib/fleet/http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; documentId: string }> };

/** DELETE /api/fleet/[id]/documents/[documentId] (planning:manage or settings:manage): removes a file or photo (soft delete, audited). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetManage();
    if (!auth.success) return auth.response;
    const { id, documentId } = await params;
    const result = await deleteFleetDocument({ companyId: auth.companyObjectId, userId: auth.user.id, id, documentId, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("DELETE /api/fleet/[id]/documents/[documentId]", error);
  }
}
