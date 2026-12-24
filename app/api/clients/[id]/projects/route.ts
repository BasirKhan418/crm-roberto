import { NextRequest, NextResponse } from "next/server";

import Client from "@/db/models/Client";
import { isValidId, listProjects } from "@/db/repository/project";
import { withProjectContracts } from "@/db/repository/project-contract";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, projectAccessOf } from "@/lib/projects/http";
import { scopedFilter } from "@/lib/tenant";
import { buildValidationError } from "@/utils/api/validation";
import { projectListQueryInput, projectListQuerySchema } from "@/validators/project.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/clients/[id]/projects (projects:view, businessCenter) → `{success, items, pagination}`: the client's
 * projects the caller can see (team visibility, M03-D7), newest first. The client must belong to the company (404).
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const notFound = NextResponse.json({ success: false, message: createI18nKey("projects.clientNotFound") }, { status: 404 });
    if (!isValidId(id)) return notFound;
    if (!(await Client.exists(scopedFilter(auth.tenant, "user", { _id: id })))) return notFound;

    const input = projectListQueryInput(request.nextUrl.searchParams);
    const parsed = projectListQuerySchema.safeParse({ ...input, clientId: id });
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await canViewProjectFinancials(auth);
    const result = await listProjects({ companyId: auth.companyObjectId, scope: auth.tenant, access: projectAccessOf(auth), query: parsed.data, canViewFinancials: canView });
    const items = canView ? await withProjectContracts(auth.companyObjectId, result.items) : result.items;
    return NextResponse.json({ success: true, items: stripFinancials("project", items, canView), pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/clients/[id]/projects", error);
  }
}
