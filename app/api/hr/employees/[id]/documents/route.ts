import { NextRequest, NextResponse } from "next/server";

import { addHrDocument } from "@/db/repository/hr-documents";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { hrDocumentSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/hr/employees/[id]/documents (hr:edit; a confidential file needs hrConfidential:edit): adds an uploaded file. Audited. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = hrDocumentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await addHrDocument({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, parsed.data, { confidential: auth.confidential.edit });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/employees/[id]/documents", error);
  }
}
