import { NextRequest, NextResponse } from "next/server";

import { createDocumentCategory, listDocumentCategories } from "@/db/repository/document-category";
import { projectScopeCondition } from "@/db/repository/document";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { assertProjectAccess } from "@/lib/projects/access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createDocumentCategorySchema, documentCategoryListQuerySchema } from "@/validators/document-category.schema";

const localeOf = (locale: unknown) => (locale === "en" ? "en" : "fr");

/**
 * GET /api/document-categories?scope=company|project[&projectId] (documents:view): the categories of an area (defaults
 * seeded on first use) with their document counts (the caller's visible documents), « Autres » and the total.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = documentCategoryListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    if (parsed.data.projectId) {
      const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId: parsed.data.projectId, userId: auth.user.id, role: auth.user.role });
      if (!access.ok) return NextResponse.json({ success: false, message: access.message }, { status: access.status });
    }
    const visibility = await projectScopeCondition(auth.companyObjectId, await documentAccessOf(auth));
    const result = await listDocumentCategories({ companyId: auth.companyObjectId, scope: parsed.data.scope, projectId: parsed.data.projectId ?? null, visibility, locale: localeOf(auth.user.locale) });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return internalError("GET /api/document-categories", error);
  }
}

/** POST /api/document-categories { scope, name, parentId? } (documents:create): « + Nouvelle catégorie » / sub-category. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createDocumentCategorySchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createDocumentCategory({ companyId: auth.companyObjectId, ...parsed.data, actorId: auth.user.id, locale: localeOf(auth.user.locale), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.item }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/document-categories", error);
  }
}
