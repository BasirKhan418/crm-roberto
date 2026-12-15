import { NextRequest, NextResponse } from 'next/server';

import { listAllContacts } from '@/db/repository/contact';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { internalError } from '@/lib/projects/http';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';
import { parseListQuery } from '@/utils/api/query';

/**
 * GET /api/contacts?search&page&limit (clients:view): every contact of the company by name, whatever its role. The
 * suppliers that are not linked to a contact are included for callers with suppliers:view.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!auth.success) return auth.response;
    const options = parseListQuery(request.nextUrl.searchParams, { defaultSortBy: 'fullName', allowedSortBy: ['fullName'], defaultLimit: 24, maxLimit: 100 });
    const suppliers = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: 'suppliers', featureFlags: auth.company.featureFlags });
    const result = await listAllContacts({ scope: auth.tenant, search: options.search || undefined, page: options.page, limit: options.limit, includeSuppliers: suppliers.canView });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError('GET /api/contacts', error);
  }
}
