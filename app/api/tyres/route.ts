import { NextRequest, NextResponse } from "next/server";

import { createTyreSet, listTyreSets } from "@/db/repository/tyre";
import { tyreGate } from "@/lib/garage/tyres-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createTyreSetSchema, tyreListQuerySchema } from "@/validators/tyre.schema";

/** GET /api/tyres (clients:view, garages): tyre sets with quick search (number, plate, customer, location, size). */
export async function GET(request: NextRequest) {
  try {
    const gate = await tyreGate("view");
    if (!gate.ok) return gate.response;
    const parsed = tyreListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listTyreSets({ companyId: gate.auth.companyObjectId, query: parsed.data });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return internalError("GET /api/tyres", error);
  }
}

/** POST /api/tyres (clients:edit): a new set, stored (location) or mounted on the vehicle. */
export async function POST(request: NextRequest) {
  try {
    const gate = await tyreGate("edit");
    if (!gate.ok) return gate.response;
    const parsed = createTyreSetSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createTyreSet({ companyId: gate.auth.companyObjectId, userId: gate.auth.user.id, input: parsed.data, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/tyres", error);
  }
}
