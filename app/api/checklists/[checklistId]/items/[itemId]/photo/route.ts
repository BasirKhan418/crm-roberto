import { NextRequest } from "next/server";

import { findChecklistPhoto } from "@/db/repository/checklist";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ checklistId: string; itemId: string }> };

/** GET /api/checklists/[checklistId]/items/[itemId]/photo (checklists:view, feature construction): 302 to a ≤ 300 s presigned URL; another company / no photo → 404. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { checklistId, itemId } = await params;
    const found = await findChecklistPhoto(auth.companyObjectId, checklistId, itemId);
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: found ? { companyId: found.companyId } : null,
      key: found?.photo.storageKey,
      fileName: found?.photo.fileName,
      contentType: found?.photo.mimeType,
      disposition: "inline",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/checklists/[checklistId]/items/[itemId]/photo", error);
  }
}
