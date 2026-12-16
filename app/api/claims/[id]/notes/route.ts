import { NextRequest, NextResponse } from "next/server";

import { addClaimNote } from "@/db/repository/insurance-claim";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimNoteSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/claims/[id]/notes { note } (projects:edit): an internal note in the claim's history (a call, a letter…). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimNoteSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await addClaimNote({ companyId: gate.auth.companyObjectId, actor: gate.actor, id, note: parsed.data.note });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/claims/[id]/notes", error);
  }
}
