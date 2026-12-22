'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { PriceRequestsList } from '@/components/purchasing/PriceRequestsList';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import type { PermissionModuleKey } from '@/lib/permissions';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** Client spec 21 Dec 2026 §5.3: supplier price requests (construction feature + purchaseOrders:view). */
export default function PriceRequestsPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/purchase-orders', user?.role, user?.modulePermissions, user?.featureFlags);

  useEffect(() => {
    if (!authLoading && !canAccess) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canAccess, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'purchasing.requests.listTitle');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess) return null;
  const can = (moduleKey: PermissionModuleKey, action: 'view' | 'create') => hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey, action });
  return (
    <CrmShell title={title}>
      <PriceRequestsList canCreate={can('purchaseOrders', 'create') && can('suppliers', 'view')} />
    </CrmShell>
  );
}
