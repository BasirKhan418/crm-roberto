import { NextRequest, NextResponse } from "next/server";

import { createDocument, listDocuments } from "@/db/repository/document";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createDocumentSchema, documentListQuerySchema } from "@/validators/document.schema";

/**
 * GET /api/documents?projectId|clientId|supplierId|category|search|page|limit (documents:view): documents plus the
 * legacy client attachments (source "client_attachment", read-only) the caller may see.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = documentListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listDocuments({ companyId: auth.companyObjectId, scope: auth.tenant, access: await documentAccessOf(auth), query: parsed.data });
    return NextResponse.json({ success: true, items: stripFinancials("document", result.items, false), pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/documents", error);
  }
}

/** POST /api/documents (documents:create): version 1 from an object uploaded with /api/documents/upload-url. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createDocumentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createDocument({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: await documentAccessOf(auth),
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("document", result.data, false) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/documents", error);
  }
}
