'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { PlanningWorkspace } from '@/components/planning/planning-workspace';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

function PlanningPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canView = canAccessCrmPath('/planning', user?.role, user?.modulePermissions, user?.featureFlags);
  const access = (moduleKey: 'planning' | 'users' | 'tasks', action: 'view' | 'create') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });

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

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{translate(locale, 'planning.ui.subtitle')}</p>
        </div>
        <PlanningWorkspace
          initialQuery={{ view: searchParams?.get('view') ?? null, date: searchParams?.get('date') ?? null, mode: searchParams?.get('mode') ?? null }}
          permissions={{ canAssign: access('planning', 'create'), canViewUsers: access('users', 'view'), canViewTasks: access('tasks', 'view') }}
        />
      </div>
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
