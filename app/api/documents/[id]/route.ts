import { NextRequest, NextResponse } from "next/server";

import { getDocument, softDeleteDocument, updateDocument } from "@/db/repository/document";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateDocumentSchema } from "@/validators/document.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/documents/[id] (documents:view): the document with every version (newest first) and the uploaders' names. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const item = await getDocument({ companyId: auth.companyObjectId, scope: auth.tenant, access: await documentAccessOf(auth), id });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("documents.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item: stripFinancials("document", item, false) });
  } catch (error) {
    return internalError("GET /api/documents/[id]", error);
  }
}

/** PATCH /api/documents/[id] (documents:edit): name, category, project/client/supplier links, tags (audited diff). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateDocumentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateDocument({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: await documentAccessOf(auth),
      id,
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("document", result.data, false) });
  } catch (error) {
    return internalError("PATCH /api/documents/[id]", error);
  }
}

/** DELETE /api/documents/[id] (documents:delete): soft delete (versions and stored files are kept, audited). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteDocument({ companyId: auth.companyObjectId, access: await documentAccessOf(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/documents/[id]", error);
  }
}
