import { NextRequest, NextResponse } from 'next/server';

import type { SupplierDoc } from '@/db/repository/contact';
import { contactOverview } from '@/db/repository/contact-overview';
import { getSupplierById } from '@/db/repository/supplier';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { contactOverviewAccess } from '@/lib/contacts/overview-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { internalError } from '@/lib/projects/http';

/**
 * GET /api/suppliers/[id]/overview (suppliers:view): everything linked to the supplier, per activity. What belongs to
 * its other roles (client…) is on the contact's own profile, GET /api/clients/[id]/overview.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'view' });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const supplier = (await getSupplierById(auth.tenant, id)) as unknown as SupplierDoc | null;
    if (!supplier) {
      return NextResponse.json({ success: false, message: createI18nKey('serverMessages.supplierNotFound') }, { status: 404 });
    }
    const data = await contactOverview({ scope: auth.tenant, access: await contactOverviewAccess(auth), clientId: null, supplierId: id });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return internalError('GET /api/suppliers/[id]/overview', error);
  }
}
