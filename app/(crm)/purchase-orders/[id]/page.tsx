'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { PurchaseOrderDetail } from '@/components/purchase-orders/PurchaseOrderDetail';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { showsConstruction } from '@/lib/industry/modules';
import { translate } from '@/lib/i18n/messages';
import { purchaseOrdersUiAccess } from '@/lib/materials/ui-access';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** M06/F2: one purchase order (construction feature + purchaseOrders:view). */
export default function PurchaseOrderPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/purchase-orders', user?.role, user?.modulePermissions, user?.featureFlags);

  useEffect(() => {
    if (!authLoading && !canAccess) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canAccess, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'purchaseOrders.entityName');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess || !params?.id) return null;

  return (
    <CrmShell title={title}>
      <PurchaseOrderDetail
        id={params.id}
        access={purchaseOrdersUiAccess(user)}
        userId={user.id}
        role={user.role ?? null}
        finalise={searchParams?.get('finalise') === '1'}
        canViewMedia={showsConstruction(user) && hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey: 'projectMedia', action: 'view' })}
      />
    </CrmShell>
  );
}
