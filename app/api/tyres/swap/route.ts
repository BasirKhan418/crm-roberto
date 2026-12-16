import { NextRequest, NextResponse } from "next/server";

import { swapTyreSets } from "@/db/repository/tyre";
import { tyreGate } from "@/lib/garage/tyres-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { tyreSwapSchema } from "@/validators/tyre.schema";

/**
 * POST /api/tyres/swap { vehicleId, mountId, location, mileageKm?, projectId?, treadDepthsMm?, reminderDate?,
 * notifyCustomer? } (clients:edit): seasonal swap: the mounted set is stored at `location`, `mountId` is mounted.
 */
export async function POST(request: NextRequest) {
  try {
    const gate = await tyreGate("edit");
    if (!gate.ok) return gate.response;
    const parsed = tyreSwapSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await swapTyreSets({ companyId: gate.auth.companyObjectId, userId: gate.auth.user.id, input: parsed.data, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("POST /api/tyres/swap", error);
  }
}
