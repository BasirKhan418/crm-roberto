import { NextRequest, NextResponse } from "next/server";

import { deleteTyreSet, getTyreSet, updateTyreSet } from "@/db/repository/tyre";
import { createI18nKey } from "@/lib/i18n/messages";
import { tyreGate } from "@/lib/garage/tyres-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateTyreSetSchema } from "@/validators/tyre.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/tyres/[id] (clients:view): one set with its history. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await tyreGate("view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const item = await getTyreSet({ companyId: gate.auth.companyObjectId, id });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("garage.tyres.errors.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/tyres/[id]", error);
  }
}

/** PATCH /api/tyres/[id] (clients:edit): details, vehicle (same customer), location while stored. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await tyreGate("edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = updateTyreSetSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateTyreSet({ companyId: gate.auth.companyObjectId, userId: gate.auth.user.id, id, input: parsed.data, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("PATCH /api/tyres/[id]", error);
  }
}

/** DELETE /api/tyres/[id] (clients:delete): soft delete (kept for the audit trail). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await tyreGate("delete");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const result = await deleteTyreSet({ companyId: gate.auth.companyObjectId, userId: gate.auth.user.id, id, ip: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("DELETE /api/tyres/[id]", error);
  }
}
