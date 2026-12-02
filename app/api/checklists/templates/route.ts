import { NextRequest, NextResponse } from "next/server";

import { createChecklistTemplate, listChecklistTemplates } from "@/db/repository/checklist";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { checklistTemplateSchema } from "@/validators/checklist.schema";

/**
 * GET /api/checklists/templates?includeArchived=1 (checklists:view, feature construction): the company's templates,
 * default first. The default "Site preparation" template is created on first use (owner's language).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const includeArchived = request.nextUrl.searchParams.get("includeArchived") === "1" && auth.permissions.canManage;
    const items = await listChecklistTemplates(auth.companyObjectId, { includeArchived });
    return NextResponse.json({ success: true, items, total: items.length });
  } catch (error) {
    return internalError("GET /api/checklists/templates", error);
  }
}

/** POST /api/checklists/templates (checklists:manage, feature construction). */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = checklistTemplateSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const item = await createChecklistTemplate({ companyId: auth.companyObjectId, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/checklists/templates", error);
  }
}
