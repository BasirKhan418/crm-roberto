import { NextRequest, NextResponse } from 'next/server';

import { deleteSupplierInteraction } from '@/db/repository/interaction';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { internalError } from '@/lib/projects/http';

/** DELETE /api/suppliers/[id]/interactions/[interactionId] (suppliers:edit). */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string; interactionId: string }> }) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'edit' });
    if (!auth.success) return auth.response;
    const { id, interactionId } = await params;
    if (!(await deleteSupplierInteraction(auth.tenant, id, interactionId))) {
      return NextResponse.json({ success: false, message: createI18nKey('serverMessages.interactionNotFound') }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: createI18nKey('serverMessages.interactionDeleted') });
  } catch (error) {
    return internalError('DELETE /api/suppliers/[id]/interactions/[interactionId]', error);
  }
}
