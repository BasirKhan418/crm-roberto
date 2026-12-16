import { NextRequest, NextResponse } from "next/server";

import { importClaimEmail } from "@/db/repository/insurance-claim-documents";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimEmailSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/claims/[id]/emails { storageKey, fileName } (projects:edit): imports an e-mail file uploaded through the
 * claim's upload-url. A .eml is parsed (sender, subject, date; attachments become documents); a .msg is kept as is.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimEmailSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await importClaimEmail({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    const { imported, ...item } = result.data;
    return NextResponse.json({ success: true, item, imported }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/claims/[id]/emails", error);
  }
}
