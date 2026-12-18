import { NextRequest, NextResponse } from "next/server";

import { createDecision, listDecisions } from "@/db/repository/decision";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createDecisionSchema, decisionListQuerySchema } from "@/validators/document.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/decisions (projects:view): the project's decision log, newest decision first. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = decisionListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listDecisions({ companyId: auth.companyObjectId, access: projectAccessOf(auth), projectId: id, query: parsed.data });
    if (!result) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/decisions", error);
  }
}

/** POST /api/projects/[id]/decisions (projects:edit) → 201. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const parsed = createDecisionSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createDecision({ companyId: auth.companyObjectId, access: projectAccessOf(auth), projectId: id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/decisions", error);
  }
}
