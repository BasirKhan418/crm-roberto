import { NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { getCompanyQuotaOverview } from "@/lib/usage/admin";

/** GET /api/settings/usage (settings:view): the caller's company quotas, limits, current-month usage and paid options. */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "view" });
    if (!auth.success) return auth.response;
    const item = await getCompanyQuotaOverview(auth.companyId);
    if (!item) return NextResponse.json({ success: false, message: "Company not found" }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    console.error("[GET /api/settings/usage]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}
