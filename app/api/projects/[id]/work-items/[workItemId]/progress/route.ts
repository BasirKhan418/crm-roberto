import { NextRequest, NextResponse } from "next/server";

import { listProgressHistory, recordProgress } from "@/db/repository/progress";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { constructionFailure, constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { progressHistoryQuerySchema, recordProgressSchema } from "@/validators/progress.schema";

type RouteParams = { params: Promise<{ id: string; workItemId: string }> };

/**
 * GET /api/projects/[id]/work-items/[workItemId]/progress?page&limit (progress:view, project access): the item's
 * progress history, newest first ((recordedAt, _id) desc), with the item's current progress. No money.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "progress", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, workItemId } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = progressHistoryQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listProgressHistory({ companyId: auth.companyObjectId, projectId: gate.project._id, workItemId, query: parsed.data });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("GET /api/projects/[id]/work-items/[workItemId]/progress", error);
  }
}

/**
 * POST /api/projects/[id]/work-items/[workItemId]/progress { mode, value, recordedAt?, note?, mediaIds? }
 * (progress:create, project access: technicians only on their projects). 201 { entry, workItem };
 * 400 invalid value / date / backdate / media; 404 unknown item; 409 removed item or below the invoiced quantity.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "progress", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, workItemId } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = recordProgressSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await recordProgress({
      companyId: auth.companyObjectId,
      project: gate.project,
      workItemId,
      actor: { userId: auth.user.id, name: String(auth.user.name ?? ""), canManage: auth.permissions.canManage },
      input: parsed.data,
      featureFlags: auth.company.featureFlags,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, ...result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/work-items/[workItemId]/progress", error);
  }
}
