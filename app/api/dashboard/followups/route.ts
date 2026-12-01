import { NextResponse } from 'next/server';

import { getDashboardFollowUps } from '@/db/repository/dashboard';
import { authorizeCompanyRoute } from '@/lib/company-route-access';

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'financialDashboard', action: 'view' });
    if (!auth.success) return auth.response;

    const followUps = await getDashboardFollowUps(auth.tenant);
    return NextResponse.json(followUps);
  } catch (error) {
    return NextResponse.json(
      { message: `Error loading dashboard follow-ups: ${String(error)}`, success: false },
      { status: 500 }
    );
  }
}
