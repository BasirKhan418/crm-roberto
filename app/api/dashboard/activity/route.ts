import { NextResponse } from 'next/server';

import { getDashboardActivity } from '@/db/repository/dashboard';
import { authorizeCompanyRoute } from '@/lib/company-route-access';

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'financialDashboard', action: 'view' });
    if (!auth.success) return auth.response;

    const activity = await getDashboardActivity(auth.tenant);
    return NextResponse.json(activity);
  } catch (error) {
    return NextResponse.json(
      { message: `Error loading dashboard activity: ${String(error)}`, success: false },
      { status: 500 }
    );
  }
}
