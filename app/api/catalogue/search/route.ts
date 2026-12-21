import { NextRequest, NextResponse } from "next/server";

import { searchCatalogue } from "@/lib/catalogue/search";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials, userMaySeePrices } from "@/lib/financials/access";
import { costVisible } from "@/lib/materials/api";
// Registers the supplier catalogues in the search (§5.1).
import "@/db/repository/supplier-catalogue";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/**
 * Client spec 21 Dec 2026 §3.4 / §5.1: GET /api/catalogue/search?q= — own catalogue + supplier catalogues, for the
 * quote lines, the extra-work report (field staff: amendments:create) and the price requests. Prices only for a
 * caller who may see them (catalogue:view, or project financials), never for a user whose « voir les prix » is off.
 */
export async function GET(request: NextRequest) {
  try {
    let viaCatalogue = true;
    let auth = await authorizeCompanyRoute({ moduleKey: "catalogue", action: "view" });
    if (!auth.success) {
      const field = await authorizeCompanyRoute({ moduleKey: "amendments", action: "create" });
      if (!field.success) return auth.response;
      auth = field;
      viaCatalogue = false;
    }
    const withPrices = (await userMaySeePrices(auth.user.id)) && (viaCatalogue || (await canViewProjectFinancials(auth)));
    const q = request.nextUrl.searchParams.get("q") ?? "";
    const limit = Number(request.nextUrl.searchParams.get("limit") ?? "") || undefined;
    // Supplier purchase prices follow the material cost right (M06-D5), and never show when « voir les prix » is off.
    const withPurchasePrices = (await userMaySeePrices(auth.user.id)) && (await costVisible(auth));
    const items = await searchCatalogue({ scope: auth.tenant, q, limit, withPrices, withPurchasePrices });
    return NextResponse.json({ success: true, data: { items, withPrices } });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error searching the catalogue") }, { status: 500 });
  }
}
