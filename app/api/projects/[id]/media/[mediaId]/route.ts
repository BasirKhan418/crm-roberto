import { NextRequest, NextResponse } from "next/server";

import { findProjectMedia, serializeMedia, softDeleteProjectMedia, updateProjectMedia } from "@/db/repository/project-media";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { mediaActorOf, projectGate } from "@/lib/media/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateProjectMediaSchema } from "@/validators/project-media.schema";

type RouteParams = { params: Promise<{ id: string; mediaId: string }> };

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("projectMedia.notFound") }, { status: 404 });

/** GET /api/projects/[id]/media/[mediaId] (projectMedia:view, project access). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, mediaId } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const row = await findProjectMedia({ companyId: auth.companyObjectId, projectId: gate.access.project._id, mediaId });
    if (!row) return notFound();
    return NextResponse.json({ success: true, item: (await serializeMedia(auth.companyObjectId, [row]))[0] });
  } catch (error) {
    return internalError("GET /api/projects/[id]/media/[mediaId]", error);
  }
}

/**
 * PATCH /api/projects/[id]/media/[mediaId] {title?, comment?, phase?, category?, workItemId?, sharedExternally?}
 * (projectMedia:edit, project access; sharedExternally only with projectMedia:manage → 403).
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, mediaId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    if (!(await findProjectMedia({ companyId: auth.companyObjectId, projectId: gate.access.project._id, mediaId }))) return notFound();
    const parsed = updateProjectMediaSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateProjectMedia({
      companyId: auth.companyObjectId,
      projectId: gate.access.project._id,
      mediaId,
      actor: mediaActorOf(auth),
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/media/[mediaId]", error);
  }
}

/**
 * DELETE /api/projects/[id]/media/[mediaId] (soft): projectMedia:manage, or the uploader (projectMedia:create) within
 * 24 h of the upload; anyone else → 403. The quota is not freed (the objects are kept).
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, mediaId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const result = await softDeleteProjectMedia({
      companyId: auth.companyObjectId,
      projectId: gate.access.project._id,
      mediaId,
      actor: mediaActorOf(auth),
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/media/[mediaId]", error);
  }
}
