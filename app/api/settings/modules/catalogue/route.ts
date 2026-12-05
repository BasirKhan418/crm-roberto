import { NextResponse } from "next/server";

import { listDiscoverableModules } from "@/db/repository/company-modules";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * GET /api/settings/modules/catalogue (company, settings:view): module discovery — active, non-core modules visible
 * to the company (public, or company-specific for it) and not yet entitled, with name, description and price
 * display (integer cents). M09/B5.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "view" });
    if (!auth.success) return auth.response;
    const items = await listDiscoverableModules(auth.companyObjectId);
    if (!items) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error("[GET /api/settings/modules/catalogue]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
