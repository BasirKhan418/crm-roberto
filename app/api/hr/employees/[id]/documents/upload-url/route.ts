import { NextRequest, NextResponse } from "next/server";

import { prepareHrUpload } from "@/db/repository/hr-documents";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { hrUploadUrlSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/hr/employees/[id]/documents/upload-url { fileName, mimeType, size } (hr:edit): presigned PUT. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = hrUploadUrlSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareHrUpload(auth.companyObjectId, id, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/hr/employees/[id]/documents/upload-url", error);
  }
}
