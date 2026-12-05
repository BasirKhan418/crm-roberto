import { NextRequest, NextResponse } from 'next/server';

import { deleteAttachment } from '@/db/repository/attachment';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string; attachmentId: string }>;
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'edit' });
    if (!access.success) {
      return access.response;
    }

    const { id, attachmentId } = await params;

    const deleted = await deleteAttachment(access.tenant, id, attachmentId);
    if (!deleted) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.attachmentDeleted") });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error deleting attachment") },
      { status: 500 },
    );
  }
}
