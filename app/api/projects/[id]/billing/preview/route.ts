import { NextRequest, NextResponse } from "next/server";

import { previewProjectInvoice } from "@/db/repository/project-billing";
import { billingErrorResponse, billingProjectGate, localeOfUser } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { billingPreviewSchema } from "@/validators/project-billing.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/billing/preview (M07/B5; projectFinancials:view, feature construction)
 * { kind: "advance"|"progress"|"final"|"full", mode?, value?, vatRate? } → `{success, item}`: the invoice the issue
 * route would create now, computed by project-finance.ts. Nothing is saved and no number is consumed.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectFinancials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = billingPreviewSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    try {
      const item = await previewProjectInvoice({
        companyId: auth.companyObjectId,
        tenant: auth.tenant,
        project: gate.project,
        ...parsed.data,
        locale: localeOfUser(auth.user.locale),
      });
      return NextResponse.json({ success: true, item });
    } catch (error) {
      const mapped = billingErrorResponse(error);
      if (mapped) return mapped;
      throw error;
    }
  } catch (error) {
    return internalError("POST /api/projects/[id]/billing/preview", error);
  }
}
