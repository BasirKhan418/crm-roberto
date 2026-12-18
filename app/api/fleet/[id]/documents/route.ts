import { NextRequest, NextResponse } from "next/server";

import { addFleetDocument } from "@/db/repository/company-fleet";
import { authorizeFleetManage } from "@/lib/fleet/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { fleetDocumentSchema } from "@/validators/workshop.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/fleet/[id]/documents { storageKey, fileName?, mimeType?, name? } (planning:manage or settings:manage): adds an uploaded file or photo. Audited. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetManage();
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = fleetDocumentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await addFleetDocument({ companyId: auth.companyObjectId, userId: auth.user.id, id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/fleet/[id]/documents", error);
  }
}
