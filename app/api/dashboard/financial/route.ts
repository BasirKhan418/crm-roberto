import { NextRequest, NextResponse } from "next/server";

import { getFinancialDashboardData } from "@/db/repository/financial-dashboard";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { parseFinancialPeriodSearchParams } from "@/lib/financial-periods";

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "financialDashboard", action: "view", feature: "financialDashboard" });
    if (!auth.success) return auth.response;

    const result = await getFinancialDashboardData({
      companyId: auth.companyId,
      userId: auth.user.id,
      role: auth.user.role,
      allowFinancialDashboardAccess: true,
      companyWideAccess: true,
      period: parseFinancialPeriodSearchParams(request.nextUrl.searchParams),
    });

    if (!result.success) {
      return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    }

    return NextResponse.json({ success: true, data: result.data });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: `Error loading financial dashboard: ${String(error)}`,
      },
      { status: 500 }
    );
  }
}