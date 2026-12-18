import { NextRequest, NextResponse } from "next/server";

import { completionClientEmail, createCompletionReport, listCompletionReports } from "@/db/repository/completion-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { COMPLETION_MODULE, completionActorOf, completionGate } from "@/lib/construction/completion-http";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { createCompletionReportSchema } from "@/validators/completion-report.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/completion-reports (completion:view, project access): every version, newest first. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await completionGate(auth, id);
    if (!gate.ok) return gate.response;
    const [items, clientEmail] = await Promise.all([
      listCompletionReports({ companyId: auth.companyObjectId, projectId: gate.project._id, canViewMoney: await canViewProjectFinancials(auth) }),
      // Client report 17 Dec 2026 (R22): the on-site signer's e-mail defaults to the client's.
      completionClientEmail({ companyId: auth.companyObjectId, clientId: gate.project.clientId }),
    ]);
    return NextResponse.json({ success: true, items, clientEmail });
  } catch (error) {
    return internalError("GET /api/projects/[id]/completion-reports", error);
  }
}

/**
 * POST /api/projects/[id]/completion-reports { completionDate?, summary? } (completion:create, project access):
 * the project's first report (version 1, draft) with the work-item and accepted-amendment snapshots and the
 * suggested photos (latest 6 before + 6 during + 12 after). 409 completion.alreadyExists when one exists.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    const parsed = createCompletionReportSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createCompletionReport({ companyId: auth.companyObjectId, project: gate.project, actor: await completionActorOf(auth, request), input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/completion-reports", error);
  }
}
