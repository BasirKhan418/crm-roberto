import { NextRequest, NextResponse } from "next/server";

import { createAssignment, listProjectAssignments } from "@/db/repository/assignment";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { assignmentListQuerySchema, createAssignmentSchema } from "@/validators/planning.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/assignments?from&to (planning:view, feature businessCenter): the project's dated assignments. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = assignmentListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const items = await listProjectAssignments({ companyId: auth.companyObjectId, projectId: id, from: parsed.data.from, to: parsed.data.to });
    if (!items) return failureResponse({ status: 404, message: createI18nKey("planning.errors.projectNotFound") });
    return NextResponse.json({ success: true, items, total: items.length });
  } catch (error) {
    return internalError("GET /api/projects/[id]/assignments", error);
  }
}

/**
 * POST /api/projects/[id]/assignments (planning:create, feature businessCenter): plans a company member on the project.
 * 201 { item, warnings[] }. Universal Planning spec P05: 409 { conflicts[] } when the person is already taken at those
 * days and hours (another assignment or booking, an approved absence, a blocking internal event). Same day at other
 * hours stays allowed; `warnings` still lists the other projects of those days.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createAssignmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const result = await createAssignment({ companyId: auth.companyObjectId, projectId: id, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request), locale: userLocale(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.assignment, warnings: result.data.warnings }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/assignments", error);
  }
}
