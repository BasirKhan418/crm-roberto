import { NextRequest, NextResponse } from "next/server";

import { findChecklist, serializeChecklists } from "@/db/repository/checklist";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ checklistId: string }> };

/** GET /api/checklists/[checklistId] (checklists:view, feature construction): one checklist with its items and progress. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { checklistId } = await params;
    const row = await findChecklist(auth.companyObjectId, checklistId);
    if (!row) return failureResponse({ status: 404, message: createI18nKey("checklists.errors.notFound") });
    const [item] = await serializeChecklists(auth.companyObjectId, [row]);
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/checklists/[checklistId]", error);
  }
}
