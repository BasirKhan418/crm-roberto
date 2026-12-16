import { NextRequest, NextResponse } from "next/server";

import { createClaim, listClaims } from "@/db/repository/insurance-claim";
import { claimGate, defaultClaimVatTreatment } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimListQuerySchema, createClaimSchema } from "@/validators/insurance-claim.schema";

/** GET /api/claims?status&q&vehicleId&clientId&projectId&insurerId&page&limit (projects:view, garages): claims, newest change first. */
export async function GET(request: NextRequest) {
  try {
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const parsed = claimListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listClaims({ companyId: gate.auth.companyObjectId, actor: gate.actor, query: parsed.data });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return internalError("GET /api/claims", error);
  }
}

/** POST /api/claims (projects:create, garages): a new claim ("new"), numbered SIN-YYYY-NNN; insurer / policy default to the vehicle's. */
export async function POST(request: NextRequest) {
  try {
    const gate = await claimGate(request, "create");
    if (!gate.ok) return gate.response;
    const parsed = createClaimSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createClaim({ companyId: gate.auth.companyObjectId, actor: gate.actor, input: parsed.data, defaultVatTreatment: await defaultClaimVatTreatment(gate.auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/claims", error);
  }
}
