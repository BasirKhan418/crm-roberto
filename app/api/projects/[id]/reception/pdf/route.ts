import { NextRequest, NextResponse } from "next/server";

import { verifiedReceptionPdf } from "@/db/repository/vehicle-reception";
import { receptionGate } from "@/lib/garage/reception-http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/reception/pdf (projects:view, garages): the signed PDF after its sha256 check (302, ≤ 300 s). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await receptionGate(id, "view");
    if (!gate.ok) return gate.response;
    const result = await verifiedReceptionPdf({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, actorUserId: gate.auth.user.id, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    const download = await authorizeFileDownload({
      companyId: gate.auth.companyId,
      fileRecord: result.data.row,
      key: result.data.key,
      fileName: result.data.fileName,
      contentType: "application/pdf",
      disposition: "inline",
    });
    return download.response as NextResponse;
  } catch (error) {
    return internalError("GET /api/projects/[id]/reception/pdf", error);
  }
}
