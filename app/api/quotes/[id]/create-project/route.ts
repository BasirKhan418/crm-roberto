import { NextRequest, NextResponse } from "next/server";

import { createProjectFromQuote } from "@/db/repository/work-item";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldsForCreate } from "@/lib/custom-fields/route-helpers";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { requireModulePermission } from "@/lib/role-matrix";
import { tenderFailureResponse } from "@/lib/tenders/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createProjectFromQuoteSchema } from "@/validators/work-item.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/quotes/[id]/create-project (projects:create AND quotes:view, feature construction): one click from an
 * accepted (or signed) quote to a project with its work items. 201 when created; 200 { alreadyExisted: true }
 * when the quote already has its project; 409 quote_not_accepted.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const quotes = await requireModulePermission({
      companyId: auth.companyId,
      role: auth.user.role,
      moduleKey: "quotes",
      action: "view",
      featureFlags: auth.company.featureFlags,
    });
    if (!quotes.success) return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });

    const { id } = await params;
    const parsed = createProjectFromQuoteSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const customFields = await customFieldsForCreate({ companyId: auth.companyId, entity: "project", input: parsed.data.customFields });
    if (!customFields.ok) return customFields.response;

    const result = await createProjectFromQuote({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: projectAccessOf(auth),
      userId: auth.user.id,
      quoteId: id,
      input: parsed.data,
      customFields: customFields.value,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return tenderFailureResponse(result);
    const canView = await canViewProjectFinancials(auth);
    return NextResponse.json(
      {
        success: true,
        project: stripFinancials("project", result.data.project, canView),
        alreadyExisted: result.data.alreadyExisted,
        workItemCount: result.data.workItemCount,
      },
      { status: result.data.alreadyExisted ? 200 : 201 }
    );
  } catch (error) {
    return internalError("POST /api/quotes/[id]/create-project", error);
  }
}
