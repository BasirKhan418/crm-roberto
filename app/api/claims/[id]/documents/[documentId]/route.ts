import { NextRequest, NextResponse } from "next/server";

import { setClaimDocumentKind } from "@/db/repository/insurance-claim-documents";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimDocumentKindUpdateSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string; documentId: string }> };

/** PATCH /api/claims/[id]/documents/[documentId] { kind } (projects:edit): confirms or changes a document's kind. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id, documentId } = await params;
    const parsed = claimDocumentKindUpdateSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await setClaimDocumentKind({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id, documentId, kind: parsed.data.kind });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/claims/[id]/documents/[documentId]", error);
  }
}
