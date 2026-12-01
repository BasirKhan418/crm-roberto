import { NextRequest, NextResponse } from "next/server";

import { getNumberingOverview, updateNumbering } from "@/db/repository/company-settings";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateNumberingSchema } from "@/validators/numbering.schema";

/**
 * M02/B5: per-company quote and invoice numbering formats (moduleKey "settings", action "manage").
 * GET → current patterns, reset policies, next numbers (not consumed), 3 examples, change history.
 * PUT → { quote?: { pattern, resetPolicy }, invoice?: { pattern, resetPolicy } }. Issued documents are
 * never renumbered; a reset-policy change after a document was numbered this year → 409.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;

    const overview = await getNumberingOverview(auth.companyObjectId);
    return NextResponse.json({ success: true, ...overview });
  } catch (error) {
    return internalError("[GET /api/settings/numbering]", error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;

    const parsed = updateNumberingSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await updateNumbering({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      payload: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("[PUT /api/settings/numbering]", error);
  }
}
