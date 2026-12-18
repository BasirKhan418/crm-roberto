'use client';

import { useRouter } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { PlanningScreen } from '@/components/agenda/PlanningScreen';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath } from '@/lib/route-access';

/** Garage sector: the workshop day (Universal Planning spec §5) — the planner by bay / equipment, hour by hour. */
function WorkshopBoardPageContent() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading } = useAuthMe();
  const allowed = canAccessCrmPath('/planning', user?.role, user?.modulePermissions, user?.featureFlags) && usesVehicles(user);

  useEffect(() => {
    if (!loading && !allowed) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [allowed, loading, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'garage.board.title');
  if (loading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;
  return (
    <CrmShell title={title}>
      <PlanningScreen initialGrouping="resource" initialPeriod="day" />
    </CrmShell>
  );
}

export default function WorkshopBoardPage() {
  return (
    <Suspense fallback={null}>
      <WorkshopBoardPageContent />
    </Suspense>
  );
}
