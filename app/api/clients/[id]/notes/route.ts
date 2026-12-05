import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { getClientById, listClientTimelineNotes } from '@/db/repository/client';
import { createNote } from '@/db/repository/note';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { createNoteSchema } from '@/validators/note.schema';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!access.success) {
      return access.response;
    }
    const scope = access.tenant;

    const { id } = await params;
    const existing = await getClientById(scope, id);

    if (!existing) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const options = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const timeline = await listClientTimelineNotes(scope, id, {
      page: options.page,
      limit: options.limit,
      search: options.search,
    });

    return NextResponse.json({ success: true, data: timeline.notes, pagination: timeline.pagination });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching client notes") }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'notes', action: 'create' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;
    const scope = access.tenant;

    const { id } = await params;
    const existing = await getClientById(scope, id);

    if (!existing) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const body = await request.json();
    const parsed = createNoteSchema.safeParse({ ...body, linkedType: 'client', linkedId: id });

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const created = await createNote(user.id, parsed.data, scope, access.companyId);
    if (!created) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.unableToCreateNoteForThisClient") }, { status: 400 });
    }

    await createActivityLog(user.id, {
      action: 'note_created',
      entityType: 'note',
      entityName: created.title,
      entityId: created._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.clientNoteCreatedSuccessfully"), data: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error creating client note") }, { status: 500 });
  }
}
