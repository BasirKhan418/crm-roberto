import { NextRequest, NextResponse } from "next/server";

import { createProjectMedia, listProjectMedia } from "@/db/repository/project-media";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { mediaActorOf, projectGate, quotaResponseOrThrow } from "@/lib/media/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createProjectMediaSchema, projectMediaListQuerySchema } from "@/validators/project-media.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/media?phase&category&workItemId&kind&from&to&page&limit (projectMedia:view, project access):
 * newest capture first (capturedAt desc, _id desc). Items never contain storage keys; files are reached through `urls`.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = projectMediaListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listProjectMedia({ companyId: auth.companyObjectId, projectId: gate.access.project._id, query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/media", error);
  }
}

/**
 * POST /api/projects/[id]/media (projectMedia:create, project access): finalises an upload from /media/presign
 * (storageKey + mediaDraftToken) or creates a comment (kind "comment", no file). 201 with the item (processing
 * "pending" for files); 400 field, 409 key already attached, 402 quota.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    // Client report 18 Dec 2026 I4: see the presign route — only a delivery note (`?purpose=delivery` AND category
    // "delivery") is accepted on a cancelled / closed project.
    const delivery = request.nextUrl.searchParams.get("purpose") === "delivery";
    const gate = await projectGate(auth, id, { write: delivery ? "orderReceipt" : true });
    if (!gate.ok) return gate.response;
    const parsed = createProjectMediaSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    if (delivery && parsed.data.category !== "delivery") {
      const refusal = projectReadOnlyResponse(gate.access.project);
      if (refusal) return refusal;
    }
    try {
      const result = await createProjectMedia({
        companyId: auth.companyObjectId,
        project: gate.access.project,
        actor: mediaActorOf(auth),
        featureFlags: auth.company.featureFlags,
        input: parsed.data,
        ipAddress: getClientIp(request),
      });
      if (!result.success) return failureResponse(result);
      return NextResponse.json({ success: true, item: result.data }, { status: 201 });
    } catch (error) {
      return quotaResponseOrThrow(error);
    }
  } catch (error) {
    return internalError("POST /api/projects/[id]/media", error);
  }
}
