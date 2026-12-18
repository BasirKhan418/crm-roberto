import { NextRequest, NextResponse } from "next/server";

import { createAmendment, listAmendments } from "@/db/repository/amendment";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { amendmentActorOf, constructionFailure, constructionProjectGate, financialsOf } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { amendmentListQuerySchema, createAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/amendments?status&page&limit (amendments:view, project access): newest first. Prices, totals
 * and contract snapshots are ABSENT without projectFinancials:view.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = amendmentListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listAmendments({ companyId: auth.companyObjectId, projectId: gate.project._id, query: parsed.data, canViewFinancials: await financialsOf(auth) });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/amendments", error);
  }
}

/**
 * POST /api/projects/[id]/amendments { title, description?, origin?, lines?, validUntil?, reportMediaIds? }
 * (amendments:manage): a draft. Lines are priced server-side (applyAmendment); without projectFinancials:view they are
 * dropped. Field staff report extra work through POST …/amendments/report. 201 { item }.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = createAmendmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createAmendment({ companyId: auth.companyObjectId, project: gate.project, actor: await amendmentActorOf(auth), input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/amendments", error);
  }
}
