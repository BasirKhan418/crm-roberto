import { NextRequest, NextResponse } from "next/server";

import { prepareReceiptUpload } from "@/db/repository/hr-expenses";
import { authorizeOwnFile } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { hrUploadUrlSchema } from "@/validators/hr.schema";

/** POST /api/hr/me/expenses/upload-url { fileName, mimeType, size } (self): presigned PUT for the receipt. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const parsed = hrUploadUrlSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareReceiptUpload(auth.companyObjectId, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/hr/me/expenses/upload-url", error);
  }
}
