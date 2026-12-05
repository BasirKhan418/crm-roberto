import { NextResponse } from 'next/server';

import { getDashboardActivity } from '@/db/repository/dashboard';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'financialDashboard', action: 'view' });
    if (!auth.success) return auth.response;

    const activity = await getDashboardActivity(auth.tenant);
    return NextResponse.json(activity);
  } catch (error) {
    return NextResponse.json(
      { message: unexpectedErrorMessage(error, "Error loading dashboard activity"), success: false },
      { status: 500 }
    );
  }
}
