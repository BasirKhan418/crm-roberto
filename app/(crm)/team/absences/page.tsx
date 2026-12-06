'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import { AbsencesWorkspace } from '@/components/absences/absences-workspace';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { canSeeTeamAbsences } from '@/lib/absences/rules';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

function TeamAbsencesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/team/absences', user?.role, user?.modulePermissions, user?.featureFlags);
  const access = (moduleKey: 'absences' | 'users', action: 'view' | 'create' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });

  useEffect(() => {
    if (!authLoading && !canAccess) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canAccess, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'absences.ui.title');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess) return null;

  const canCreate = access('absences', 'create');
  const canManage = access('absences', 'manage');
  const canSeeTeam = canSeeTeamAbsences({ canView: access('absences', 'view'), canCreate, canManage });

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
        <AbsencesWorkspace
          currentUserId={user.id}
          initialTab={searchParams?.get('tab') ?? null}
          permissions={{ canCreate, canManage, canSeeTeam, canViewUsers: access('users', 'view') }}
        />
      </div>
    </CrmShell>
  );
}

export default function TeamAbsencesPage() {
  return (
    <Suspense fallback={null}>
      <TeamAbsencesContent />
    </Suspense>
  );
}
