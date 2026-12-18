import { NextRequest, NextResponse } from "next/server";

import { reopenAmendment } from "@/db/repository/amendment";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { amendmentActorOf, constructionFailure, constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; amendmentId: string }> };

/**
 * POST /api/projects/[id]/amendments/[amendmentId]/reopen (amendments:manage): expired → draft (409 otherwise). The
 * number is kept; the next send creates a new link.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const result = await reopenAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, actor: await amendmentActorOf(auth), ipAddress: getClientIp(request) });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/amendments/[amendmentId]/reopen", error);
  }
}
