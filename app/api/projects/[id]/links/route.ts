import { NextRequest, NextResponse } from "next/server";

import { setProjectLink } from "@/db/repository/project";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { projectLinkSchema } from "@/validators/project.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string }> };

async function handle(request: NextRequest, { params }: RouteParams, link: boolean) {
  const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
  if (!auth.success) return auth.response;
  const { id } = await params;
  {
    const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
    if (readOnly) return readOnly;
  }
  const parsed = projectLinkSchema.safeParse(await readJson(request));
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  const result = await setProjectLink({
    companyId: auth.companyObjectId,
    scope: auth.tenant,
    access: projectAccessOf(auth),
    id,
    type: parsed.data.type,
    recordId: parsed.data.id,
    link,
    ipAddress: getClientIp(request),
  });
  if (!result.success) return failureResponse(result);
  return NextResponse.json({ success: true, item: result.data });
}

/** POST /api/projects/[id]/links { type, id } (projects:edit): same company AND same client, else 400. */
export async function POST(request: NextRequest, context: RouteParams) {
  try {
    return await handle(request, context, true);
  } catch (error) {
    return internalError("POST /api/projects/[id]/links", error);
  }
}

/** DELETE /api/projects/[id]/links { type, id } (projects:edit). */
export async function DELETE(request: NextRequest, context: RouteParams) {
  try {
    return await handle(request, context, false);
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/links", error);
  }
}
