import { NextRequest, NextResponse } from "next/server";

import { amendmentContractPreview, deleteAmendment, getAmendment, updateAmendment } from "@/db/repository/amendment";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { amendmentActorOf, constructionFailure, constructionProjectGate, financialsOf } from "@/lib/construction/progress-amendment-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { isProjectLockedFor } from "@/lib/projects/status";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ id: string; amendmentId: string }> };

const wantsContractPreview = (request: NextRequest) => request.nextUrl.searchParams.get("include") === "contractPreview";

/**
 * GET /api/projects/[id]/amendments/[amendmentId] (amendments:view, project access). Money only with projectFinancials:view.
 * M07/F2: `?include=contractPreview` adds `contractPreview` ({ before, after } contract totals in cents, or null) for
 * projectFinancials:view holders on a reported / draft amendment (opt-in, so the default shape is unchanged).
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const canViewFinancials = await financialsOf(auth);
    const item = await getAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, canViewFinancials });
    if (!item) return failureResponse({ status: 404, message: createI18nKey("amendments.notFound") });
    // Client report 18 Dec 2026 I4: on a cancelled / closed project the amendment is read, not changed — no action is
    // offered, so the detail page shows no edit / send / cancel / reopen / delete button (the write routes answer 409).
    if (isProjectLockedFor(gate.project.status)) item.allowedActions = [];
    if (wantsContractPreview(request) && canViewFinancials) {
      return NextResponse.json({ success: true, item, contractPreview: await amendmentContractPreview({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId }) });
    }
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/projects/[id]/amendments/[amendmentId]", error);
  }
}

/**
 * PATCH /api/projects/[id]/amendments/[amendmentId] { title?, description?, lines?, validUntil?, reportMediaIds? }
 * (amendments:edit): reported | draft only (409 otherwise). Lines re-priced server-side (400 / 409 on `lines.<i>`,
 * e.g. removal exceeding the uninvoiced quantity); status, number, totals, signing and companyId are ignored.
 * M07/F2: `?include=contractPreview` as on GET (the detail page's debounced save shows the server's contract impact).
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = updateAmendmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, actor: await amendmentActorOf(auth), input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return constructionFailure(result);
    if (wantsContractPreview(request) && (await financialsOf(auth))) {
      return NextResponse.json({ success: true, item: result.data, contractPreview: await amendmentContractPreview({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId }) });
    }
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
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const result = await deleteAmendment({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, actor: await amendmentActorOf(auth), ipAddress: getClientIp(request) });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/amendments/[amendmentId]", error);
  }
}
