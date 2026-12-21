'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { PriceRequestDetail } from '@/components/purchasing/PriceRequestDetail';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** Client spec 21 Dec 2026 §5.3: one price request — the supplier offers side by side. */
export default function PriceRequestPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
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
  if (!canAccess || !params?.id) return null;
  const can = (action: 'edit' | 'manage') => hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey: 'purchaseOrders', action });
  return (
    <CrmShell title={title}>
      <PriceRequestDetail id={params.id} canEdit={can('edit')} canAccept={can('manage')} />
    </CrmShell>
  );
}
