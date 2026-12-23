import { NextRequest, NextResponse } from 'next/server';

import { findContactMatches } from '@/db/repository/contact';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { internalError } from '@/lib/projects/http';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';

/**
 * GET /api/contacts/match?name&vatNumber&email (clients:view): contacts of the company that already have this name (case and
 * accents ignored), VAT number or e-mail. Asked by the forms before a contact is created, to offer the existing one.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!auth.success) return auth.response;
    const params = request.nextUrl.searchParams;
    const suppliers = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: 'suppliers', featureFlags: auth.company.featureFlags });
    const items = await findContactMatches({
      scope: auth.tenant,
      name: (params.get('name') ?? '').slice(0, 200),
      vatNumber: (params.get('vatNumber') ?? '').slice(0, 60),
      email: (params.get('email') ?? '').slice(0, 254),
      includeClients: true,
      includeSuppliers: suppliers.canView,
    });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError('GET /api/contacts/match', error);
  }
}
