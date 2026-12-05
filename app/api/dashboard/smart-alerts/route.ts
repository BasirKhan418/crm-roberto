import { NextResponse } from "next/server";

import { getFinancialSmartAlertsData } from "@/db/repository/financial-dashboard";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "financialDashboard", action: "view", feature: "financialDashboard" });
    if (!auth.success) return auth.response;

    const result = await getFinancialSmartAlertsData({
      companyId: auth.companyId,
      userId: auth.user.id,
      role: auth.user.role,
      allowFinancialDashboardAccess: true,
      companyWideAccess: true,
    });

    if (!result.success) {
      return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    }

    return NextResponse.json({ success: true, data: result.data });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: unexpectedErrorMessage(error, "Error loading smart alerts"),
      },
      { status: 500 }
    );
  }
}