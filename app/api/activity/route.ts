import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog, listActivities } from '@/db/repository/activity';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { createActivitySchema } from '@/validators/activity.schema';

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const options = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt', 'updatedAt', 'action', 'entityType', 'entityName'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const isReadParam = request.nextUrl.searchParams.get('isRead');
    const isRead = isReadParam === 'true' ? true : isReadParam === 'false' ? false : undefined;

    const result = await listActivities(auth.tenant, auth.user.id, {
      ...options,
      isRead,
    });

    return NextResponse.json({
      success: true,
      data: result.items,
      pagination: result.pagination,
      unreadCount: result.unreadCount,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error fetching activity logs: ${String(error)}` }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = createActivitySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const created = await createActivityLog(auth.user.id, parsed.data, auth.companyId);

    return NextResponse.json({ success: true, message: 'Activity log created', data: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error creating activity log: ${String(error)}` }, { status: 500 });
  }
}
