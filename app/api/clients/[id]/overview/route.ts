import { NextRequest, NextResponse } from 'next/server';

import { getClientById } from '@/db/repository/client';
import { findLinkedSupplier } from '@/db/repository/contact';
import { contactOverview } from '@/db/repository/contact-overview';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { contactOverviewAccess } from '@/lib/contacts/overview-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { internalError } from '@/lib/projects/http';

/**
 * GET /api/clients/[id]/overview (clients:view): everything linked to the contact, current and previous, per activity.
 * A section is present only when the caller may open its module; the linked supplier record is included.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!(await getClientById(auth.tenant, id))) {
      return NextResponse.json({ success: false, message: createI18nKey('serverMessages.clientNotFound') }, { status: 404 });
    }
    const supplier = await findLinkedSupplier(auth.tenant, id);
    const data = await contactOverview({ scope: auth.tenant, access: await contactOverviewAccess(auth), clientId: id, supplierId: supplier ? String(supplier._id) : null });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return internalError('GET /api/clients/[id]/overview', error);
  }
}
