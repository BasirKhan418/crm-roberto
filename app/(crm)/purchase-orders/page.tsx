'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { PurchaseOrdersWorkspace } from '@/components/purchase-orders/PurchaseOrdersWorkspace';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from '@/lib/materials/constants';
import { purchaseOrdersUiAccess } from '@/lib/materials/ui-access';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

function PurchaseOrdersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/purchase-orders', user?.role, user?.modulePermissions, user?.featureFlags);
  const requested = searchParams?.get('status') ?? '';
  const initialStatus = (PURCHASE_ORDER_STATUSES as readonly string[]).includes(requested) ? (requested as PurchaseOrderStatus) : '';

  useEffect(() => {
    if (!authLoading && !canAccess) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canAccess, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'purchaseOrders.entityNamePlural');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess) return null;

  return (
    <CrmShell title={title}>
      <PurchaseOrdersWorkspace
        key={initialStatus}
        access={purchaseOrdersUiAccess(user)}
        initialStatus={initialStatus}
        canPickSupplier={hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey: 'suppliers', action: 'view' })}
      />
    </CrmShell>
  );
}

/** M06/F2: purchase orders (construction feature + purchaseOrders:view); `?status=pending_approval` opens the approval inbox. */
export default function PurchaseOrdersPage() {
  return (
    <Suspense fallback={null}>
      <PurchaseOrdersContent />
    </Suspense>
  );
}
