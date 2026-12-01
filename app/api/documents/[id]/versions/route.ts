import { NextRequest, NextResponse } from "next/server";

import { addDocumentVersion } from "@/db/repository/document";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { addDocumentVersionSchema } from "@/validators/document.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/documents/[id]/versions (documents:edit): appends version N+1 (never overwrites) and makes it current. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = addDocumentVersionSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await addDocumentVersion({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: await documentAccessOf(auth),
      id,
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("document", result.data, false) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/documents/[id]/versions", error);
  }
}
