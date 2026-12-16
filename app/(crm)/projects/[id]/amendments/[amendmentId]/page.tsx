'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { AmendmentDetail } from '@/components/projects/amendments/AmendmentDetail';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { amendmentText } from '@/lib/garage/additional-work';
import { usesVehicles } from '@/lib/industry/modules';
import type { PermissionModuleKey } from '@/lib/permissions';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/** M07/F2: one amendment of a project (construction feature + amendments:view; the API checks project access). */
export default function AmendmentPage() {
  const router = useRouter();
  const params = useParams<{ id: string; amendmentId: string }>();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'manage') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = user?.featureFlags?.construction === true && access('amendments', 'view');

  useEffect(() => {
    if (!authLoading && user && !canView) router.replace(getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules));
  }, [authLoading, canView, router, user]);

  // Garages: « Travaux supplémentaires » (automotive requirements §8).
  const title = amendmentText(locale, 'amendments.entityName', usesVehicles(user));
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView || !params?.id || !params.amendmentId) return null;

  return (
    <CrmShell title={title}>
      <div className="mx-auto w-full max-w-3xl">
        <AmendmentDetail
          projectId={params.id}
          amendmentId={params.amendmentId}
          rights={{
            canEdit: access('amendments', 'edit'),
            canManage: access('amendments', 'manage'),
            canDelete: access('amendments', 'delete'),
            canViewFinancials: access('projectFinancials', 'view'),
            canViewProgress: access('progress', 'view'),
            canViewMedia: access('projectMedia', 'view'),
          }}
        />
      </div>
    </CrmShell>
  );
}
