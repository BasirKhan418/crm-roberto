'use client';

import { useState } from 'react';

import { toast } from 'sonner';
import { useSWRConfig } from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import { ActiveModulesSection } from '@/components/settings/modules/ActiveModulesSection';
import { DiscoverModulesSection } from '@/components/settings/modules/DiscoverModulesSection';
import { IndustryTemplateSection } from '@/components/settings/modules/IndustryTemplateSection';
import { modulesText } from '@/components/settings/modules/modules-text';
import { ModulesPlanCard } from '@/components/settings/modules/ModulesPlanCard';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { saveHiddenModules, useCompanyModules, useModuleCatalogue, type CompanyModuleItem } from '@/hooks/useCompanyModules';
import { nextHiddenModuleKeys } from '@/lib/modules/modules-page';
import { normalizeRole } from '@/lib/permissions';

/**
 * M09/F2: company settings → Modules (administrators; the settings layout redirects anyone else).
 * (1) Your plan, (2) Active modules with "Show in menu" (hidden ≠ disabled), (3) Discover more modules + request,
 * and the M09/F6 "Industry template" section (preview → apply with planHash).
 */
export default function SettingsModulesPage() {
  const { locale } = useLocale();
  const t = modulesText(locale);
  const { user } = useAuthMe();
  const role = normalizeRole(user?.role);
  const isAdministrator = role === 'administrator' || role === 'super_admin';
  const { mutate: globalMutate } = useSWRConfig();
  const { view, error, isLoading, mutate } = useCompanyModules();
  const catalogue = useModuleCatalogue();
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  async function toggle(module: CompanyModuleItem, show: boolean) {
    if (!view) return;
    setPendingKey(module.key);
    const hiddenModuleKeys = nextHiddenModuleKeys(view.hiddenModuleKeys, module.key, !show);
    const result = await saveHiddenModules(hiddenModuleKeys);
    setPendingKey(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message, 'settingsModules.page.active.updateFailed'));
      return;
    }
    await mutate({ success: true, item: result.data.item }, { revalidate: false });
    // Menus read hiddenModules from /api/me and the sidebar from /api/sidebar.
    void globalMutate((key) => typeof key === 'string' && (key.startsWith('/api/me') || key.startsWith('/api/sidebar')));
    toast.success(t('active.updated'));
  }

  return (
    <div className="space-y-8" data-testid="settings-modules-page">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {isLoading ? (
        <div className="space-y-4" role="status" aria-label={t('title')}>
          <Skeleton className="h-40 w-full" />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        </div>
      ) : error || !view ? (
        <div className="space-y-2">
          <ErrorMessage message={error?.message || t('loadError')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <>
          <ModulesPlanCard licence={view.licence} locale={locale} />
          <ActiveModulesSection modules={view.modules} locale={locale} canManage={isAdministrator} pendingKey={pendingKey} onToggle={(module, show) => void toggle(module, show)} />
        </>
      )}

      <DiscoverModulesSection
        items={catalogue.items}
        isLoading={catalogue.isLoading}
        error={catalogue.error ? catalogue.error.message || t('loadError') : null}
        locale={locale}
        canRequest={isAdministrator}
        onRetry={() => void catalogue.mutate()}
        onRequested={() => void catalogue.mutate()}
      />

      <IndustryTemplateSection locale={locale} canApply={isAdministrator} />
    </div>
  );
}
