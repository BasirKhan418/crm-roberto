'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { MaterialsWorkspace } from '@/components/materials/MaterialsWorkspace';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { materialsUiAccess } from '@/lib/materials/ui-access';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** M06/F1: materials catalogue (construction feature + materials:view, canAccessCrmPath). */
export default function MaterialsPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/materials', user?.role, user?.modulePermissions, user?.featureFlags);

  useEffect(() => {
    if (!authLoading && !canAccess) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canAccess, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'materials.entityNamePlural');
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
      <MaterialsWorkspace
        access={materialsUiAccess(user)}
        canPickSupplier={hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey: 'suppliers', action: 'view' })}
        canOrder={hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey: 'purchaseOrders', action: 'create' })}
      />
    </CrmShell>
  );
}
