import { NextRequest, NextResponse } from "next/server";

import { prepareClaimUpload } from "@/db/repository/insurance-claim-documents";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimUploadUrlSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/claims/[id]/documents/upload-url { fileName, mimeType, size } (projects:edit): presigned PUT for a claim file. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimUploadUrlSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareClaimUpload({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id, ...parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/claims/[id]/documents/upload-url", error);
  }
}
