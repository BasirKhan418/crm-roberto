import { NextRequest, NextResponse } from "next/server";

import { signReceptionOnsite } from "@/db/repository/vehicle-reception";
import { receptionActorOf, receptionGate } from "@/lib/garage/reception-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { receptionSignSchema } from "@/validators/vehicle-reception.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/reception/sign (projects:edit, garages): the customer signs the reception report on site.
 * The report is frozen, its PDF archived; 409 when already signed or changed meanwhile.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await receptionGate(id, "edit");
    if (!gate.ok) return gate.response;
    const parsed = receptionSignSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await signReceptionOnsite({ companyId: gate.auth.companyObjectId, project: gate.project, actor: receptionActorOf(gate.auth, request), input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/reception/sign", error);
  }
}
