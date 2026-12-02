'use client';

import { ChecklistTemplates } from '@/components/settings/checklist-templates';
import { useAuthMe } from '@/hooks/useAuthMe';
import { hasModuleActionAccess } from '@/lib/route-access';

/** M05/F4: checklist templates (view with checklists:view, edit with checklists:manage); access in app/settings/layout.tsx. */
export default function ChecklistTemplatesSettingsPage() {
  const { user } = useAuthMe();
  const canManage = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'checklists', action: 'manage' });
  return <ChecklistTemplates canManage={canManage} />;
}
