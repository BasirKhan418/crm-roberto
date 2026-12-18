'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import { PlanningScreen } from '@/components/agenda/PlanningScreen';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { isPlannerPeriod } from '@/lib/planning/planner-view';
import { isPlanningGrouping } from '@/lib/planning/resources';
import { canAccessCrmPath, getDefaultCrmLandingPath } from '@/lib/route-access';

/** Universal Planning (spec 18 Dec 2026): the « Planning métier » tab of the Agenda, one planner for every sector. */
function PlanningPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canView = canAccessCrmPath('/planning', user?.role, user?.modulePermissions, user?.featureFlags);

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'planning.ui.title');
  if (authLoading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView) return null;

  // Former links keep working: ?mode=people|sites → grouping, ?view=day|week|month → period.
  const legacyMode = searchParams?.get('mode');
  const group = searchParams?.get('group') ?? (legacyMode === 'people' ? 'person' : legacyMode === 'sites' ? 'project' : null);
  const view = searchParams?.get('view');
  return (
    <CrmShell title={title}>
      <PlanningScreen
        initialGrouping={isPlanningGrouping(group) ? group : null}
        initialPeriod={isPlannerPeriod(view) ? view : null}
        initialDate={searchParams?.get('date') ?? null}
      />
    </CrmShell>
  );
}

export default function PlanningPage() {
  return (
    <Suspense fallback={null}>
      <PlanningPageContent />
    </Suspense>
  );
}
