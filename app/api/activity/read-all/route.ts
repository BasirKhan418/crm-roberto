import { NextResponse } from 'next/server';

import { markAllActivitiesAsRead } from '@/db/repository/activity';
import { authorizeSelfRoute } from '@/lib/company-route-access';

export async function PATCH() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const modifiedCount = await markAllActivitiesAsRead(auth.tenant, auth.user.id);

    return NextResponse.json({
      success: true,
      message: 'Notifications marked as read',
      modifiedCount,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error marking notifications as read: ${String(error)}` }, { status: 500 });
  }
}
