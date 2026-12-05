import { NextResponse } from 'next/server';

import { getDashboardFollowUps } from '@/db/repository/dashboard';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'financialDashboard', action: 'view' });
    if (!auth.success) return auth.response;

    const followUps = await getDashboardFollowUps(auth.tenant);
    return NextResponse.json(followUps);
  } catch (error) {
    return NextResponse.json(
      { message: unexpectedErrorMessage(error, "Error loading dashboard follow-ups"), success: false },
      { status: 500 }
    );
  }
}
