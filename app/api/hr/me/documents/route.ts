import { NextRequest, NextResponse } from "next/server";

import { addHrDocument } from "@/db/repository/hr-documents";
import { authorizeOwnFile } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { ownDocumentSchema } from "@/validators/hr.schema";

/** POST /api/hr/me/documents (self): sends a file to HR (confidential until HR files it). Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const parsed = ownDocumentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await addHrDocument({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, auth.employee._id, { ...parsed.data, category: "other" }, { confidential: true, byEmployee: auth.employee });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/me/documents", error);
  }
}
