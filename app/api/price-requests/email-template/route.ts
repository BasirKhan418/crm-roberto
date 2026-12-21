import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { purchasingTemplate } from "@/lib/purchasing/email-templates";

/**
 * Client spec 21 Dec 2026 §5.3: GET /api/price-requests/email-template?locale=fr|en (purchaseOrders:view) — the
 * company's « Demande de prix » text (or the standard one), variables not replaced, to pre-fill the send window.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const locale = request.nextUrl.searchParams.get("locale") === "en" ? "en" : "fr";
    const template = await purchasingTemplate(auth.companyObjectId, "priceRequest", locale);
    return NextResponse.json({ success: true, template });
  } catch (error) {
    return internalError("GET /api/price-requests/email-template", error);
  }
}
