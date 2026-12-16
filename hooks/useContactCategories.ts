'use client';

import { useMemo } from 'react';

import { useAuthMe } from '@/hooks/useAuthMe';
import { CONTACT_CATEGORY_URLS, visibleContactCategories, type ContactCategory } from '@/lib/contacts/categories';
import { showsSiteWork, usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, isNavPathHidden } from '@/lib/route-access';

/** The contact categories this user works with: the company's trade, its active modules and the user's permissions. */
export function useContactCategories(): ContactCategory[] {
  const { user } = useAuthMe();
  return useMemo(() => {
    if (!user) return [];
    const opens = (url: string) => !isNavPathHidden(url, user.hiddenModules) && canAccessCrmPath(url, user.role, user.modulePermissions, user.featureFlags);
    return visibleContactCategories({
      buildingTrade: showsSiteWork(user),
      garageTrade: usesVehicles(user),
      canViewClients: opens(CONTACT_CATEGORY_URLS.clients),
      canViewSuppliers: opens(CONTACT_CATEGORY_URLS.suppliers),
    });
  }, [user]);
}
