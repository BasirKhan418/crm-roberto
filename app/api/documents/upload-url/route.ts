import { NextRequest, NextResponse } from "next/server";

import { prepareDocumentUpload } from "@/db/repository/document";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { documentUploadUrlSchema } from "@/validators/document.schema";

/**
 * POST /api/documents/upload-url (documents:create, feature businessCenter): checks the declared file (type, size) and
 * the records it will be linked to, then returns a presigned PUT (≤ 300 s) for companies/<companyId>/documents/….
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = documentUploadUrlSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareDocumentUpload({ companyId: auth.companyObjectId, scope: auth.tenant, access: await documentAccessOf(auth), input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/documents/upload-url", error);
  }
}
