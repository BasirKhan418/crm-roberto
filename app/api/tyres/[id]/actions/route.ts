import { NextRequest, NextResponse } from "next/server";

import { tyreAction } from "@/db/repository/tyre";
import { tyreGate } from "@/lib/garage/tyres-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { tyreActionSchema } from "@/validators/tyre.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/tyres/[id]/actions { action, location?, mileageKm?, projectId?, treadDepthsMm?, condition?, note?,
 * reminderDate?, notifyCustomer? } (clients:edit): store / mount / return / dispose / inspect. 409 when the move is
 * not allowed from the current status or another set is already mounted on the vehicle.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await tyreGate("edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = tyreActionSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await tyreAction({ companyId: gate.auth.companyObjectId, userId: gate.auth.user.id, id, input: parsed.data, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("POST /api/tyres/[id]/actions", error);
  }
}
