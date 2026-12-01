import { authorizeCompanyRoute } from '@/lib/company-route-access';

/**
 * Export routes: financialDashboard/export permission + `exports` feature, via the shared authorizer
 * (M01: also rejects suspended companies). The returned `user.companyId` is the session's company.
 */
export async function authorizeCompanyExportRoute() {
  const auth = await authorizeCompanyRoute({ moduleKey: 'financialDashboard', action: 'export', feature: 'exports' });
  if (!auth.success) {
    return { success: false as const, response: auth.response };
  }

  return {
    success: true as const,
    user: {
      ...auth.user,
      companyId: auth.companyId,
    },
    tenant: auth.tenant,
  };
}
