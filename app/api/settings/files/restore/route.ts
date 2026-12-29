import { NextRequest, NextResponse } from "next/server";

import { restoreFile } from "@/db/repository/file-recovery";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { restoreFileSchema } from "@/validators/file-recovery.schema";

/**
 * POST /api/settings/files/restore { storageKey, fileName, confirmIds? } (settings:manage): puts an uploaded original back
 * wherever its content is missing. `likely` = same name and size without a stored fingerprint: sent again with confirmIds.
 * Never replaces a file. Audited.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const parsed = restoreFileSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await restoreFile({ companyId: auth.companyObjectId, userId: auth.user.id, ...parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/settings/files/restore", error);
  }
}
