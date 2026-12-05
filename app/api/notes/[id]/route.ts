import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { deleteNoteById, getNoteById, updateNoteById } from '@/db/repository/note';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { buildValidationError } from '@/utils/api/validation';
import { updateNoteSchema } from '@/validators/note.schema';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'notes', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const note = await getNoteById(scope, id);

    if (!note) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.noteNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: note });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching note") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'notes', action: 'edit' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const body = await request.json();
    const parsed = updateNoteSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const updated = await updateNoteById(scope, id, parsed.data);
    if (!updated) {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.noteNotFoundOrLinkedClientSupplier") },
        { status: 404 }
      );
    }

    await createActivityLog(auth.user.id, {
      action: 'note_updated',
      entityType: 'note',
      entityName: updated.title,
      entityId: updated._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.noteUpdatedSuccessfully"), data: updated });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating note") }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'notes', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const existing = await getNoteById(scope, id);

    if (!existing) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.noteNotFound") }, { status: 404 });
    }

    const removed = await deleteNoteById(scope, id);
    if (!removed) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.noteNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'note_deleted',
      entityType: 'note',
      entityName: existing.title,
      entityId: existing._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.noteDeletedSuccessfully") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting note") }, { status: 500 });
  }
}
