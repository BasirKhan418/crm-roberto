import { NextRequest, NextResponse } from "next/server";

import { prepareRestoreUpload } from "@/db/repository/file-recovery";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { restoreUploadSchema } from "@/validators/file-recovery.schema";

/** POST /api/settings/files/upload-url { fileName, mimeType, size } (settings:manage): presigned PUT of an original to put back. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const parsed = restoreUploadSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareRestoreUpload(auth.companyObjectId, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/settings/files/upload-url", error);
  }
}
