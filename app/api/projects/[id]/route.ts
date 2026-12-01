import { NextRequest, NextResponse } from "next/server";

import { getProject, softDeleteProject, updateProject } from "@/db/repository/project";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldsForUpdate } from "@/lib/custom-fields/route-helpers";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateProjectSchema, type CreateProjectInput } from "@/validators/project.schema";

type RouteParams = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const project = await getProject({ companyId: auth.companyObjectId, scope: auth.tenant, access: projectAccessOf(auth), id });
    if (!project) return notFound();
    return NextResponse.json({ success: true, item: stripFinancials("project", project, await canViewProjectFinancials(auth)) });
  } catch (error) {
    return internalError("GET /api/projects/[id]", error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateProjectSchema.safeParse(await readJson(request) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const data = parsed.data as Partial<CreateProjectInput>;

    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: "project", scope: auth.tenant, id, input: data.customFields });
    if (!cf.ok) return cf.response;

    const canView = await canViewProjectFinancials(auth);
    const input = { ...data };
    delete input.customFields;
    // The budget amount is only writable with projectFinancials (hours stay editable).
    if (!canView && input.budget) input.budget = { hours: input.budget.hours };

    const result = await updateProject({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: projectAccessOf(auth),
      id,
      input,
      customFields: cf.value,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("project", result.data, canView) });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]", error);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteProject({ companyId: auth.companyObjectId, access: projectAccessOf(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]", error);
  }
}
