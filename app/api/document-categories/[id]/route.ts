import { NextRequest, NextResponse } from "next/server";

import { deleteDocumentCategory, renameDocumentCategory } from "@/db/repository/document-category";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { renameDocumentCategorySchema } from "@/validators/document-category.schema";

type RouteParams = { params: Promise<{ id: string }> };
const localeOf = (locale: unknown) => (locale === "en" ? "en" : "fr");

/** PATCH /api/document-categories/[id] { name } (documents:edit): rename (defaults too). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = renameDocumentCategorySchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await renameDocumentCategory({ companyId: auth.companyObjectId, id, name: parsed.data.name, actorId: auth.user.id, locale: localeOf(auth.user.locale), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("PATCH /api/document-categories/[id]", error);
  }
}

/** DELETE /api/document-categories/[id] (documents:delete): its documents go to « Autres »; sub-categories first. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await deleteDocumentCategory({ companyId: auth.companyObjectId, id, actorId: auth.user.id, locale: localeOf(auth.user.locale), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, moved: result.moved });
  } catch (error) {
    return internalError("DELETE /api/document-categories/[id]", error);
  }
}
