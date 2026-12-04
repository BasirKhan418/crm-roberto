import { NextResponse } from "next/server";

import { getCompanyTemplateOverview } from "@/db/repository/industry-templates";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { templateInternalError } from "@/lib/templates/http";

/**
 * GET /api/settings/templates (settings:view): the PUBLISHED industry templates (summary + counts, never another
 * company's data) and the caller company's industry + applied templates.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "view" });
    if (!auth.success) return auth.response;
    const overview = await getCompanyTemplateOverview(auth.companyObjectId);
    return NextResponse.json({ success: true, items: overview.items, current: overview.current });
  } catch (error) {
    return templateInternalError("[GET /api/settings/templates]", error);
  }
}
