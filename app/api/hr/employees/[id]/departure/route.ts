import { NextRequest, NextResponse } from "next/server";

import { addReturnItem, cancelDeparture, closeDepartureAccess, recordDeparture, setReturnItem } from "@/db/repository/hr-departure";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { departureSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/hr/employees/[id]/departure (hr:edit): records, changes or cancels the last day, closes the access to this
 * company now, and follows what has to be returned. Audited.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = departureSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const actor = { companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request), isAdmin: auth.user.role === "administrator" || auth.user.role === "super_admin" };
    const input = parsed.data;
    const result =
      input.action === "record"
        ? await recordDeparture(actor, id, input.lastDay)
        : input.action === "cancel"
          ? await cancelDeparture(actor, id)
          : input.action === "close_access"
            ? await closeDepartureAccess(actor, id)
            : input.action === "item"
              ? await setReturnItem(actor, id, input)
              : await addReturnItem(actor, id, input.label);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/hr/employees/[id]/departure", error);
  }
}
