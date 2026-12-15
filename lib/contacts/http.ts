/** Shared checks of the routes that change the roles of a contact. */
import { NextResponse } from 'next/server';

import { assertSupplierCapacity, rolesNeedNewSupplier } from '@/db/repository/contact';
import type { CompanyRouteAccess } from '@/lib/company-route-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/**
 * « Fournisseur » / « Sous-traitant » may create a supplier record: the caller needs suppliers:create and the free
 * trial needs room for it (TrialLimitError → 402). Returns the refusal, or null when the roles can be saved.
 */
export async function refuseSupplierRoles(auth: Granted, contact: { clientId?: string | null; roles: unknown; name?: string | null; vatNumber?: string | null }): Promise<NextResponse | null> {
  if (!(await rolesNeedNewSupplier({ scope: auth.tenant, ...contact }))) return null;
  const suppliers = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: 'suppliers', featureFlags: auth.company.featureFlags });
  if (!suppliers.canCreate) {
    return NextResponse.json({ success: false, message: createI18nKey('contacts.supplierRoleForbidden') }, { status: 403 });
  }
  await assertSupplierCapacity(auth.companyId);
  return null;
}
