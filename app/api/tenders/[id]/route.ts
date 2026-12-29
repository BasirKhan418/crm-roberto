import { NextRequest, NextResponse } from "next/server";

import { getTender, softDeleteTender } from "@/db/repository/tender";
import { updateTenderInfo } from "@/db/repository/tender-response";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { TENDER_ZONES_VERSION } from "@/lib/tenders/zones";
import { ensureTenderZones } from "@/lib/tenders/zones-backfill";
import { tenderFailureResponse, tenderNotFound, toTenderView } from "@/lib/tenders/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateTenderInfoSchema } from "@/validators/tender.schema";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/tenders/[id] (tenders:view, feature construction): the tender with its rows. Another company's → 404. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    let tender = await getTender({ companyId: auth.companyObjectId, id });
    if (!tender) return tenderNotFound();
    // Client list 23 Dec 2026 §1: an older import gets its missing price positions once (a file problem never blocks the page).
    if (tender.status === "review" && (!tender.zonesFilledAt || (tender.zonesVersion ?? 0) < TENDER_ZONES_VERSION)) {
      const current = tender;
      tender = await ensureTenderZones(current).catch((error) => {
        console.error("[tender-zones]", id, error);
        return current;
      });
    }
    return NextResponse.json({ success: true, tender: toTenderView(tender) });
  } catch (error) {
    return internalError("GET /api/tenders/[id]", error);
  }
}

/**
 * PATCH /api/tenders/[id] (tenders:edit, feature construction): title, client, project and the information typed at
 * import (client spec 21 Dec 2026 §2.2: sender, Cc, contact, project reference, locality, lot, deadline, start date).
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateTenderInfoSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateTenderInfo({ companyId: auth.companyObjectId, scope: auth.tenant, id, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, tender: toTenderView(result.data) });
  } catch (error) {
    return internalError("PATCH /api/tenders/[id]", error);
  }
}

/** DELETE /api/tenders/[id] (tenders:delete): soft delete; a validated tender → 409. The original file is kept. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "delete", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteTender({ companyId: auth.companyObjectId, id, userId: auth.user.id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/tenders/[id]", error);
  }
}
