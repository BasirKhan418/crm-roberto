import { NextRequest, NextResponse } from "next/server";

import { getStatementTemplate, saveStatementTemplate } from "@/db/repository/statement-template";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { localeOfUser } from "@/lib/construction/billing-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { statementTemplateSchema } from "@/validators/statement-template.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/invoices/[id]/statement-template (client spec 21 Dec 2026 §4.2; invoices:manage, feature construction):
 * the general contractor's template of a situation — source document, free-text zones, last filled copy, and the
 * situation's figures to copy. Not a situation → 400; another company's → 404.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await getStatementTemplate({ companyId: auth.companyObjectId, tenant: auth.tenant, invoiceId: id, locale: localeOfUser(auth.user.locale) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/invoices/[id]/statement-template", error);
  }
}

/** PUT /api/invoices/[id]/statement-template { sourceDocumentId?, zones? }: sets the template (a project PDF) and / or its zones. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = statementTemplateSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveStatementTemplate({ companyId: auth.companyObjectId, tenant: auth.tenant, invoiceId: id, input: parsed.data, actorId: auth.user.id, locale: localeOfUser(auth.user.locale), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/invoices/[id]/statement-template", error);
  }
}
