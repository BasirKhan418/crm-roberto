import { NextRequest, NextResponse } from "next/server";

import { reprocessProjectMedia } from "@/db/repository/project-media";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { mediaActorOf, projectGate } from "@/lib/media/http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; mediaId: string }> };

/**
 * POST /api/projects/[id]/media/[mediaId]/reprocess (projectMedia:manage, project access): a "failed" item goes back
 * to "pending" with a new processing job; any other status → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, mediaId } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const result = await reprocessProjectMedia({
      companyId: auth.companyObjectId,
      projectId: gate.access.project._id,
      mediaId,
      actor: mediaActorOf(auth),
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 202 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/media/[mediaId]/reprocess", error);
  }
}
