import { NextRequest, NextResponse } from "next/server";

import { getCompletionReport, updateCompletionReport } from "@/db/repository/completion-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { COMPLETION_MODULE, completionActorOf, completionGate } from "@/lib/construction/completion-http";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateCompletionReportSchema } from "@/validators/completion-report.schema";

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/** GET /api/projects/[id]/completion-reports/[reportId] (completion:view, project access). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId } = await params;
    const gate = await completionGate(auth, id);
    if (!gate.ok) return gate.response;
    const item = await getCompletionReport({ companyId: auth.companyObjectId, projectId: gate.project._id, reportId, canViewMoney: await canViewProjectFinancials(auth) });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("completion.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/projects/[id]/completion-reports/[reportId]", error);
  }
}

/**
 * PATCH /api/projects/[id]/completion-reports/[reportId] (completion:edit, project access), DRAFT only:
 * completionDate, summary, mediaIds (≤ 60 photos of this project), reservations (replace the list), customerComments,
 * refreshSnapshot. Signed → 409 completion.immutable; sent / refused / superseded → 409 completion.invalidTransition.
 * status, signature, pdf fields, snapshots and companyId are never read from the body.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    const parsed = updateCompletionReportSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateCompletionReport({ companyId: auth.companyObjectId, project: gate.project, reportId, actor: await completionActorOf(auth, request), input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/completion-reports/[reportId]", error);
  }
}
