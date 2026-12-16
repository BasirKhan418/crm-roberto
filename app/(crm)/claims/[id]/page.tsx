'use client';

import { useParams, useRouter } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { ClaimBillingTab } from '@/components/garage/claims/ClaimBillingTab';
import { ClaimDetail } from '@/components/garage/claims/ClaimDetail';
import { ClaimDocumentsTab } from '@/components/garage/claims/ClaimDocumentsTab';
import { ClaimPortalTab } from '@/components/garage/portal/ClaimPortalTab';
import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** Garage sector (§9): one insurance claim (projects:view, garages). */
function ClaimPageContent() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { locale } = useLocale();
  const t = claimText(locale);
  const { user, loading } = useAuthMe();
  const allowed = canAccessCrmPath('/claims', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);
  const canInvoice = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'invoices', action: 'create' });
  const can = (action: 'edit' | 'delete') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action });

  useEffect(() => {
    if (!loading && !allowed) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [allowed, loading, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  if (loading) {
    return (
      <CrmShell title={t('title')}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;
  return (
    <CrmShell title={t('title')}>
      <ClaimDetail
        id={id}
        rights={{ canEdit: can('edit'), canDelete: can('delete') }}
        extraTabs={(claim, refresh) => [
          { value: 'documents', label: t('tabs.documents'), content: <ClaimDocumentsTab claim={claim} canEdit={can('edit')} onChanged={refresh} /> },
          // Money tab only for users who see project finances (the API leaves `decision` out otherwise).
          { value: 'access', label: t('tabs.access'), content: <ClaimPortalTab claim={claim} canEdit={can('edit')} /> },
          ...('decision' in claim ? [{ value: 'billing', label: t('tabs.billing'), content: <ClaimBillingTab claim={claim} canInvoice={canInvoice} onChanged={refresh} /> }] : []),
        ]}
      />
    </CrmShell>
  );
}

export default function ClaimPage() {
  return (
    <Suspense fallback={null}>
      <ClaimPageContent />
    </Suspense>
  );
}
