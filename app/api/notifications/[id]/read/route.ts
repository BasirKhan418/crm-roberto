import mongoose from 'mongoose';
import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Notification from '@/db/models/Notification';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function PATCH(_request: Request, { params }: RouteParams) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.notificationNotFound") }, { status: 404 });
    }

    await ConnectDb();

    const updated = await Notification.findOneAndUpdate(
      scopedFilter(auth.tenant, 'userId', { _id: id, userId: auth.user.id }),
      { $set: { isRead: true } },
      { returnDocument: 'after' }
    ).lean();

    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.notificationNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error marking notification as read") },
      { status: 500 }
    );
  }
}
