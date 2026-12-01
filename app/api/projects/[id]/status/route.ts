import { NextRequest, NextResponse } from "next/server";

import { setProjectStatus } from "@/db/repository/project";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { projectStatusSchema } from "@/validators/project.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/projects/[id]/status { to } (projects:edit): guarded status machine (lib/projects/status.ts). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = projectStatusSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await setProjectStatus({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: projectAccessOf(auth),
      id,
      to: parsed.data.to,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("project", result.data, await canViewProjectFinancials(auth)) });
  } catch (error) {
    return internalError("POST /api/projects/[id]/status", error);
  }
}
