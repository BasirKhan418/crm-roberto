import { NextRequest, NextResponse } from "next/server";

import { verifiedSignedPdf } from "@/db/repository/completion-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { COMPLETION_MODULE, completionGate } from "@/lib/construction/completion-http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/**
 * GET /api/projects/[id]/completion-reports/[reportId]/pdf (completion:view, project access): the signed PDF. Its
 * sha256 is verified on EVERY download: mismatch or missing object → 500 completion.pdfIntegrity + SecurityEvent;
 * otherwise 302 to a presigned GET (≤ 300 s), audited. Not signed → 409 completion.notSigned.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId } = await params;
    const gate = await completionGate(auth, id);
    if (!gate.ok) return gate.response;
    const result = await verifiedSignedPdf({ companyId: auth.companyObjectId, projectId: gate.project._id, reportId, actorUserId: auth.user.id, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: result.data.row,
      key: result.data.key,
      fileName: result.data.fileName,
      contentType: "application/pdf",
      disposition: "inline",
    });
    return download.response as NextResponse;
  } catch (error) {
    return internalError("GET /api/projects/[id]/completion-reports/[reportId]/pdf", error);
  }
}
