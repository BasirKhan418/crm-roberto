import { NextRequest, NextResponse } from "next/server";

import { createCompletionVersion } from "@/db/repository/completion-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { COMPLETION_MODULE, completionActorOf, completionGate } from "@/lib/construction/completion-http";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/**
 * POST /api/projects/[id]/completion-reports/[reportId]/new-version (completion:manage, project access): the latest
 * version only. sent / refused → that version becomes "superseded" (its link stops working); signed → it stays
 * signed and untouched (the new draft references it through supersedesId). draft / superseded → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    const result = await createCompletionVersion({ companyId: auth.companyObjectId, project: gate.project, reportId, actor: await completionActorOf(auth, request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/completion-reports/[reportId]/new-version", error);
  }
}
