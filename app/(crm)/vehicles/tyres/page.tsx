'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { TyreList } from '@/components/garage/tyres/TyreList';
import { tyreText } from '@/components/garage/tyres/tyre-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** Garages (automotive requirements §12): « Pneumatiques », every tyre set of the company with quick location search. */
export default function TyresPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const t = tyreText(locale);
  const { user, loading } = useAuthMe();
  const allowed = canAccessCrmPath('/vehicles', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);
  const can = (action: 'edit' | 'delete') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'clients', action });

  useEffect(() => {
    if (!loading && user && !allowed) router.replace(getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules));
  }, [allowed, loading, router, user]);

  if (loading || !user) {
    return (
      <CrmShell title={t('title')}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;
  return (
    <CrmShell title={t('title')}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <TyreList rights={{ canEdit: can('edit'), canDelete: can('delete') }} />
      </div>
    </CrmShell>
  );
}
