import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { saveTenderPricingSettings } from "@/lib/tenders/answer";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { buildValidationError } from "@/utils/api/validation";
import { tenderPricingSettingsSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PUT /api/tenders/[id]/pricing (tenders:edit, feature construction) — client spec 21 Dec 2026 §2.4: the global
 * percentage under the TOTAL, the VAT rate, and the cover letter's validity, lead time and reservations. The unit
 * prices themselves are saved with the rows (PATCH /api/tenders/[id]/rows).
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = tenderPricingSettingsSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveTenderPricingSettings({ companyId: auth.companyObjectId, id, actorId: auth.user.id, input: parsed.data, confirmSentChange: parsed.data.confirmSentChange });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, tender: toTenderView(result.data) });
  } catch (error) {
    return internalError("PUT /api/tenders/[id]/pricing", error);
  }
}
