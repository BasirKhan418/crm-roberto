import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Notification from '@/db/models/Notification';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';

export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    await ConnectDb();

    const [items, unreadCount] = await Promise.all([
      Notification.find(scopedFilter(auth.tenant, 'userId', { userId: auth.user.id }))
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      Notification.countDocuments(scopedFilter(auth.tenant, 'userId', { userId: auth.user.id, isRead: false })),
    ]);

    return NextResponse.json({
      success: true,
      data: items,
      unreadCount,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: `Error fetching notifications: ${String(error)}` },
      { status: 500 }
    );
  }
}
