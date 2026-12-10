'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { DueRemindersCard } from '@/components/vehicles/DueRemindersCard';
import { VehicleList } from '@/components/vehicles/VehicleList';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** Garage sector: the customers' vehicles (clients:view) and the maintenance due in the next 30 days. */
export default function VehiclesPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/vehicles', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);

  useEffect(() => {
    if (!authLoading && user && !canAccess) router.replace(getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules));
  }, [authLoading, canAccess, router, user]);

  const title = translate(locale, 'vehicles.entityNamePlural');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess) return null;
  const canEdit = hasModuleActionAccess({ role: user.role, modulePermissions: user.modulePermissions, moduleKey: 'clients', action: 'edit' });

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{translate(locale, 'vehicles.pageDescription')}</p>
        </div>
        <DueRemindersCard />
        <VehicleList canCreate={canEdit} />
      </div>
    </CrmShell>
  );
}
