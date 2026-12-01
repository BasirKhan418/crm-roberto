import { NextResponse } from 'next/server';

import { getDashboardStats } from '@/db/repository/dashboard';
import { authorizeCompanyRoute } from '@/lib/company-route-access';

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'financialDashboard', action: 'view' });
    if (!auth.success) return auth.response;

    const stats = await getDashboardStats(auth.tenant);
    return NextResponse.json(stats);
  } catch (error) {
    return NextResponse.json(
      { message: `Error loading dashboard stats: ${String(error)}`, success: false },
      { status: 500 }
    );
  }
}
