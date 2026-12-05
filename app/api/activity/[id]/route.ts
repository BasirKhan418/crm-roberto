import { NextRequest, NextResponse } from 'next/server';

import {
  deleteActivityById,
  getActivityById,
  updateActivityById,
} from '@/db/repository/activity';
import { buildValidationError } from '@/utils/api/validation';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { updateActivitySchema } from '@/validators/activity.schema';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { id } = await params;
    const item = await getActivityById(auth.tenant, auth.user.id, id);

    if (!item) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.activityLogNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: item });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching activity log") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { id } = await params;
    const body = await request.json();
    const parsed = updateActivitySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const updated = await updateActivityById(auth.tenant, auth.user.id, id, parsed.data);
    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.activityLogNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.activityLogUpdated"), data: updated });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating activity log") }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { id } = await params;
    const removed = await deleteActivityById(auth.tenant, auth.user.id, id);

    if (!removed) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.activityLogNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.activityLogDeleted") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting activity log") }, { status: 500 });
  }
}
