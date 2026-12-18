import { NextRequest, NextResponse } from "next/server";

import { prepareFleetUpload } from "@/db/repository/company-fleet";
import { authorizeFleetManage } from "@/lib/fleet/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { fleetUploadUrlSchema } from "@/validators/workshop.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/fleet/[id]/documents/upload-url { fileName, mimeType, size } (planning:manage or settings:manage): presigned PUT. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetManage();
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = fleetUploadUrlSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareFleetUpload({ companyId: auth.companyObjectId, id, ...parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/fleet/[id]/documents/upload-url", error);
  }
}
