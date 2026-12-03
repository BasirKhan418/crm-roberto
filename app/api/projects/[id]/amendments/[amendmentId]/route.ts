import { NextRequest, NextResponse } from "next/server";

import { deleteAmendment, getAmendment, updateAmendment } from "@/db/repository/amendment";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { amendmentActorOf, constructionFailure, constructionProjectGate, financialsOf } from "@/lib/construction/progress-amendment-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ id: string; amendmentId: string }> };

/** GET /api/projects/[id]/amendments/[amendmentId] (amendments:view, project access). Money only with projectFinancials:view. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const item = await getAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, canViewFinancials: await financialsOf(auth) });
    if (!item) return failureResponse({ status: 404, message: createI18nKey("amendments.notFound") });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/projects/[id]/amendments/[amendmentId]", error);
  }
}

/**
 * PATCH /api/projects/[id]/amendments/[amendmentId] { title?, description?, lines?, validUntil?, reportMediaIds? }
 * (amendments:edit): reported | draft only (409 otherwise). Lines re-priced server-side (400 / 409 on `lines.<i>`,
 * e.g. removal exceeding the uninvoiced quantity); status, number, totals, signing and companyId are ignored.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = updateAmendmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, actor: await amendmentActorOf(auth), input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/amendments/[amendmentId]", error);
  }
}

/** DELETE /api/projects/[id]/amendments/[amendmentId] (amendments:delete): soft delete, reported | draft only (409 otherwise). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "delete", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const result = await deleteAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, actor: await amendmentActorOf(auth), ipAddress: getClientIp(request) });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/amendments/[amendmentId]", error);
  }
}
