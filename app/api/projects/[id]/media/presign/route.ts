import { NextRequest, NextResponse } from "next/server";

import { prepareMediaUpload } from "@/db/repository/project-media";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { projectGate, quotaResponseOrThrow } from "@/lib/media/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { mediaPresignSchema } from "@/validators/project-media.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/media/presign {fileName, mimeType, sizeBytes, kind} (projectMedia:create, feature
 * construction, project access): allow-list, size (CompanySettings.media.maxUploadMb; large video only with
 * videoMessages), storage quota (402) → { uploadUrl, storageKey, mediaDraftToken, expiresIn ≤ 300 }.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    // Client report 18 Dec 2026 I4: no upload on a cancelled / closed project, except the delivery note of goods
    // already ordered (`?purpose=delivery`, the receipt dialog) — the receipt itself stays possible.
    const gate = await projectGate(auth, id, { write: request.nextUrl.searchParams.get("purpose") === "delivery" ? "orderReceipt" : true });
    if (!gate.ok) return gate.response;
    const parsed = mediaPresignSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    try {
      const result = await prepareMediaUpload({ companyId: auth.companyObjectId, projectId: gate.access.project._id, featureFlags: auth.company.featureFlags, input: parsed.data });
      if (!result.success) return failureResponse(result);
      return NextResponse.json({ success: true, item: result.data });
    } catch (error) {
      return quotaResponseOrThrow(error);
    }
  } catch (error) {
    return internalError("POST /api/projects/[id]/media/presign", error);
  }
}
