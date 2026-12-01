import { NextRequest, NextResponse } from "next/server";

import { reorderDefinitions } from "@/db/repository/custom-field";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { reorderCustomFieldsSchema } from "@/validators/custom-field.schema";

export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "customFields", action: "manage", feature: "customFields" });
    if (!auth.success) return auth.response;

    const parsed = reorderCustomFieldsSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await reorderDefinitions({
      companyId: auth.companyObjectId,
      entity: parsed.data.entity,
      orderedIds: parsed.data.orderedIds,
      userId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, items: result.data });
  } catch (error) {
    return internalError("[PUT /api/custom-fields/reorder]", error);
  }
}
