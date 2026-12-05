import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog, listClientActivities } from '@/db/repository/activity';
import {
  deleteClientById,
  getClientById,
  listClientTimelineNotes,
  updateClientById,
} from '@/db/repository/client';
import { listClientInteractions } from '@/db/repository/interaction';
import { listClientAttachments } from '@/db/repository/attachment';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { updateClientSchema } from '@/validators/client.schema';
import { customFieldsForUpdate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const client = await getClientById(scope, id);
    if (!client) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const timelineOptions = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const [timeline, interactions, attachments, activities] = await Promise.all([
      listClientTimelineNotes(scope, id, {
        page: timelineOptions.page,
        limit: timelineOptions.limit,
        search: timelineOptions.search,
      }),
      listClientInteractions(scope, id),
      listClientAttachments(scope, id),
      listClientActivities(scope, id),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        client,
        timeline: timeline.notes,
        interactions,
        attachments,
        activities,
      },
      pagination: timeline.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching client detail") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'edit' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const body = await request.json();
    const parsed = updateClientSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const scope = auth.tenant;
    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'client', scope, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;
    const updated = await updateClientById(scope, id, withCustomFields(parsed.data, cf.value));
    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'client_updated',
      entityType: 'client',
      entityName: updated.fullName,
      entityId: updated._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.clientUpdatedSuccessfully"), data: updated });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating client") }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const existing = await getClientById(scope, id);

    if (!existing) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const removed = await deleteClientById(scope, id);
    if (!removed) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'client_deleted',
      entityType: 'client',
      entityName: existing.fullName,
      entityId: existing._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.clientDeletedSuccessfully") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting client") }, { status: 500 });
  }
}
