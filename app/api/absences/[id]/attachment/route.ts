import { NextRequest } from "next/server";

import { findAbsenceAttachment } from "@/db/repository/absence";
import { absenceActorOf } from "@/lib/absences/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/absences/[id]/attachment (absences:view, feature businessCenter): 302 to a presigned URL (≤ 300 s) of the
 * private attachment, for its owner or a user with absences:manage only. Anyone else, another company or no
 * attachment → 404 (never reveals existence).
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const row = await findAbsenceAttachment(auth.companyObjectId, absenceActorOf(auth), id);
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: row,
      key: row?.attachment?.storageKey,
      fileName: row?.attachment?.fileName,
      contentType: row?.attachment?.mimeType,
      disposition: row?.attachment?.mimeType === "application/pdf" || row?.attachment?.mimeType.startsWith("image/") ? "inline" : "attachment",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/absences/[id]/attachment", error);
  }
}
