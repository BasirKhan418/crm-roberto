import { NextRequest, NextResponse } from 'next/server';

import { findLinkedSupplier } from '@/db/repository/contact';
import { deleteInteraction } from '@/db/repository/interaction';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string; interactionId: string }>;
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'edit' });
    if (!access.success) {
      return access.response;
    }

    const { id, interactionId } = await params;

    const supplier = await findLinkedSupplier(access.tenant, id);
    const deleted = await deleteInteraction(access.tenant, id, interactionId, supplier ? String(supplier._id) : null);
    if (!deleted) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.interactionNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.interactionDeleted") });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error deleting interaction") },
      { status: 500 },
    );
  }
}
