import { NextRequest, NextResponse } from "next/server";

import { reportOwnAccident } from "@/db/repository/hr-records";
import { authorizeOwnFile } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { ownAccidentSchema } from "@/validators/hr.schema";

/** POST /api/hr/me/accidents (self): tells HR about a workplace accident. Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const parsed = ownAccidentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await reportOwnAccident({ companyId: auth.companyObjectId, userId: auth.user.id, role: String(auth.user.role ?? ""), ipAddress: getClientIp(request) }, auth.employee, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/me/accidents", error);
  }
}
