import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Company from '@/db/models/Company';
import ConnectionLog from '@/db/models/ConnectionLog';
import { getAdminSession } from '@/app/api/admin/_shared';
import { countRecentModuleRequests } from '@/db/repository/company-modules';
import { countPendingRegistrations } from '@/db/repository/registration';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  const session = await getAdminSession();
  if (!session.success) {
    return session.response;
  }

  try {
    await ConnectDb();

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [suspendedCount, failedAccessCount, moduleRequestCount, pendingRegistrations] = await Promise.all([
      Company.countDocuments({ deletedAt: null, status: 'suspended' }),
      ConnectionLog.countDocuments({
        eventType: { $in: ['login_failed', 'portal_login_failed'] },
        createdAt: { $gte: since },
      }),
      // M09-D13: module requests of the last 30 days (AuditLog "module_requested").
      countRecentModuleRequests(),
      countPendingRegistrations(),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        companies: {
          suspendedCount,
        },
        logs: {
          failedAccessCount,
        },
        modules: {
          requestCount: moduleRequestCount,
        },
        registrations: {
          pendingCount: pendingRegistrations,
        },
      },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching admin sidebar badges") },
      { status: 500 }
    );
  }
}