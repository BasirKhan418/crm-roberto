import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { createNote, listNotes } from '@/db/repository/note';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { createNoteSchema } from '@/validators/note.schema';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'notes', action: 'view' });
    if (!auth.success) return auth.response;

    const params = request.nextUrl.searchParams;
    const linkedTypeRaw = params.get('linkedType');
    const linkedType = linkedTypeRaw === 'client' || linkedTypeRaw === 'supplier' ? linkedTypeRaw : undefined;
    const linkedId = (params.get('linkedId') || '').trim() || undefined;

    const options = parseListQuery(params, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt', 'updatedAt', 'title', 'followUpDate'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const scope = auth.tenant;
    const result = await listNotes(scope, {
      ...options,
      linkedType,
      linkedId,
    });

    return NextResponse.json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching notes") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'notes', action: 'create' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = createNoteSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const scope = auth.tenant;
    const created = await createNote(auth.user.id, parsed.data, scope, auth.companyId);

    if (!created) {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.linkedClientSupplierNotFoundOrInaccessible") },
        { status: 404 }
      );
    }

    await createActivityLog(auth.user.id, {
      action: 'note_created',
      entityType: 'note',
      entityName: created.title,
      entityId: created._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.noteCreatedSuccessfully"), data: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error creating note") }, { status: 500 });
  }
}
