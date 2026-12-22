import { NextRequest, NextResponse } from "next/server";

import { assignFleetResource, fleetResourceExists, listFleetAssignments } from "@/lib/fleet/assignments";
import { createI18nKey } from "@/lib/i18n/messages";
import { authorizeFleetManage, authorizeFleetView } from "@/lib/fleet/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { assignFleetSchema } from "@/validators/fleet-assignment.schema";

type RouteParams = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("garage.resources.errors.notFound") }, { status: 404 });

/** GET /api/fleet/[id]/assignments (planning:view): the assignment history (employee with phone, or site), newest first. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetView();
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!(await fleetResourceExists(auth.companyObjectId, id))) return notFound();
    return NextResponse.json({ success: true, items: await listFleetAssignments(auth.companyObjectId, id) });
  } catch (error) {
    return internalError("GET /api/fleet/[id]/assignments", error);
  }
}

/** POST /api/fleet/[id]/assignments { target: user|project|none, userId?, projectId?, note? } (planning manage). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetManage();
    if (!auth.success) return auth.response;
    const { id } = await params;
    // Ownership before the body: another company's vehicle is « not found », never « invalid input ».
    if (!(await fleetResourceExists(auth.companyObjectId, id))) return notFound();
    const parsed = assignFleetSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;
    const result = await assignFleetResource({
      companyId: auth.companyObjectId,
      resourceId: id,
      target: input.target,
      userId: input.target === "user" ? input.userId : null,
      projectId: input.target === "project" ? input.projectId : null,
      note: input.target === "none" ? null : (input.note ?? null),
      actorId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, items: await listFleetAssignments(auth.companyObjectId, id) });
  } catch (error) {
    return internalError("POST /api/fleet/[id]/assignments", error);
  }
}
