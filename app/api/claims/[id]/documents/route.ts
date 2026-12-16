import { NextRequest, NextResponse } from "next/server";

import { addClaimDocument, listClaimDocuments } from "@/db/repository/insurance-claim-documents";
import { claimDocumentClassifier, garageAiAvailable } from "@/lib/garage/claim-classifier";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimDocumentSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/claims/[id]/documents (projects:view): the claim's documents (kind, file, download link) and linked photos. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const result = await listClaimDocuments({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("GET /api/claims/[id]/documents", error);
  }
}

/**
 * POST /api/claims/[id]/documents { storageKey, fileName, mimeType, name, kind } (projects:edit): adds an uploaded file.
 * kind "auto" (phase 5, §19): the kind is suggested from the file name and the first page (AI only with the Garage AI
 * assistant option) and marked "suggested" until a user confirms it.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimDocumentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const classify = claimDocumentClassifier({ companyId: gate.auth.companyId, aiEnabled: garageAiAvailable(gate.auth.company.featureFlags) });
    const result = await addClaimDocument({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id, input: parsed.data, classify });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/claims/[id]/documents", error);
  }
}
