import { NextRequest, NextResponse } from "next/server";

import { createProjectChecklist, listProjectChecklists } from "@/db/repository/checklist";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { createProjectChecklistSchema, projectChecklistQuerySchema } from "@/validators/checklist.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/checklists?date (checklists:view, feature construction): the project's checklists (one day or all). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = projectChecklistQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const items = await listProjectChecklists({ companyId: auth.companyObjectId, projectId: id, date: parsed.data.date });
    if (!items) return failureResponse({ status: 404, message: createI18nKey("checklists.errors.projectNotFound") });
    return NextResponse.json({ success: true, items, total: items.length });
  } catch (error) {
    return internalError("GET /api/projects/[id]/checklists", error);
  }
}

/**
 * POST /api/projects/[id]/checklists {date, templateId?} (checklists:create, feature construction): the project's
 * checklist for that day, from the template (default template when none). Idempotent per (project, day):
 * 201 when created, 200 with the existing one otherwise.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = createProjectChecklistSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const result = await createProjectChecklist({ companyId: auth.companyObjectId, projectId: id, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.item, created: result.data.created }, { status: result.data.created ? 201 : 200 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/checklists", error);
  }
}
