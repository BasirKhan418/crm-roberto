import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Notification from '@/db/models/Notification';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function POST() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    await ConnectDb();

    const result = await Notification.updateMany(
      scopedFilter(auth.tenant, 'userId', { userId: auth.user.id, isRead: false }),
      { $set: { isRead: true } }
    );

    return NextResponse.json({
      success: true,
      modifiedCount: result.modifiedCount,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error marking all notifications as read") },
      { status: 500 }
    );
  }
}
