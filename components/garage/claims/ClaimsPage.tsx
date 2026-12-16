'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { ClaimsList } from '@/components/garage/claims/ClaimsList';
import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import type { ClaimStage } from '@/lib/garage/claims';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/**
 * Garage sector (§9): insurance claims (projects:view, garages). `stage` = the menu entries « Expertises »,
 * « Demandes de prise en charge » and « Suivi des accords et refus » (§1): the same list on that group of statuses.
 * ?status= preselects a status (dashboard links); ?new=1&clientId&vehicleId&projectId opens the form prefilled.
 * Wrap in <Suspense> (useSearchParams).
 */
export function ClaimsPageContent({ stage }: { stage: ClaimStage | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const t = claimText(locale);
  const { user, loading } = useAuthMe();
  const allowed = canAccessCrmPath('/claims', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);
  const canCreate = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'create' });

  useEffect(() => {
    if (!loading && !allowed) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [allowed, loading, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = stage ? t(`stages.${stage}.title`) : t('title');
  const subtitle = stage ? t(`stages.${stage}.subtitle`) : t('subtitle');
  if (loading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;
  const param = (key: string) => searchParams.get(key) || null;
  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <ClaimsList
          key={stage ?? 'all'}
          canCreate={canCreate}
          initialStatus={stage ?? param('status')}
          openCreate={canCreate && searchParams.get('new') === '1'}
          createDefaults={{ clientId: param('clientId'), vehicleId: param('vehicleId'), projectId: param('projectId') }}
        />
      </div>
    </CrmShell>
  );
}
