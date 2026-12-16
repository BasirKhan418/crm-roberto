import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { updateWorkshopResource } from "@/db/repository/workshop";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateWorkshopResourceSchema } from "@/validators/workshop.schema";

type RouteParams = { params: Promise<{ id: string }> };

const patchSchema = updateWorkshopResourceSchema.extend({ archived: z.boolean().optional() }).strip();

/** PATCH (settings:manage): rename, change kind / order / notes, archive or restore (`archived`). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = patchSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateWorkshopResource({ companyId: auth.companyObjectId, userId: auth.user.id, id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/workshop/resources/[id]", error);
  }
}

/** DELETE (settings:manage): archives the resource (repair orders and appointments keep it in their history). */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await updateWorkshopResource({ companyId: auth.companyObjectId, userId: auth.user.id, id, input: { archived: true } });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/workshop/resources/[id]", error);
  }
}
