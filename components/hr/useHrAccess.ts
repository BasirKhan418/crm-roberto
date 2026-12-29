'use client';

import { useEffect } from 'react';

import { useRouter } from 'next/navigation';

import { useAuthMe } from '@/hooks/useAuthMe';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import type { PermissionModuleAction } from '@/lib/permissions';

/** What the caller may do on the HR pages; someone without hr:view is sent to their own landing page. The APIs decide. */
export function useHrAccess(path: '/hr' | '/hr/time' | '/my-hr') {
  const router = useRouter();
  const { user, loading } = useAuthMe();
  const allowed = canAccessCrmPath(path, user?.role, user?.modulePermissions, user?.featureFlags);
  useEffect(() => {
    if (!loading && !allowed) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [allowed, loading, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);
  const can = (moduleKey: 'hr' | 'hrConfidential' | 'hrTime', action: PermissionModuleAction) => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  return { user, loading, allowed, can };
}
