import { NextRequest, NextResponse } from "next/server";

import { getReception, saveReceptionDraft } from "@/db/repository/vehicle-reception";
import { receptionGate } from "@/lib/garage/reception-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { receptionDraftSchema } from "@/validators/vehicle-reception.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/reception (projects:view, garages): the order's reception report, or null. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await receptionGate(id, "view");
    if (!gate.ok) return gate.response;
    return NextResponse.json({ success: true, item: await getReception({ companyId: gate.auth.companyObjectId, project: gate.project }) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/reception", error);
  }
}

/** PUT /api/projects/[id]/reception (projects:edit, garages): saves the draft (created on first save). Signed → 409. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await receptionGate(id, "edit");
    if (!gate.ok) return gate.response;
    const parsed = receptionDraftSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveReceptionDraft({ companyId: gate.auth.companyObjectId, project: gate.project, userId: gate.auth.user.id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/projects/[id]/reception", error);
  }
}
