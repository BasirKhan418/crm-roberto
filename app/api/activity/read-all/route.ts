import { NextResponse } from 'next/server';

import { markAllActivitiesAsRead } from '@/db/repository/activity';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function PATCH() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const modifiedCount = await markAllActivitiesAsRead(auth.tenant, auth.user.id);

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.notificationsMarkedAsRead"),
      modifiedCount,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error marking notifications as read") }, { status: 500 });
  }
}
