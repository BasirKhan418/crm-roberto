'use client';

import { InfoIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { Locale } from '@/components/providers/locale-provider';
import type { CompanyModuleItem } from '@/hooks/useCompanyModules';
import { canToggleVisibility, groupActiveModules, moduleSource } from '@/lib/modules/modules-page';

import { modulesText } from './modules-text';

function ModuleCard({
  module,
  locale,
  canManage,
  pending,
  onToggle,
}: {
  module: CompanyModuleItem;
  locale: Locale;
  canManage: boolean;
  pending: boolean;
  onToggle: (module: CompanyModuleItem, show: boolean) => void;
}) {
  const t = modulesText(locale);
  const name = module.name[locale] || module.name.en;
  const description = module.description[locale] || module.description.en;
  const source = moduleSource(module);
  const switchId = `module-hide-${module.key}`;
  return (
    <li
      className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card p-4 shadow-sm"
      data-testid={`module-card-${module.key}`}
      data-hidden={module.hidden ? 'true' : 'false'}
      data-source={source}
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">{name}</h4>
          <Badge variant="secondary" data-testid={`module-source-${module.key}`}>
            {t(`sources.${source}`)}
          </Badge>
          {module.hidden ? <Badge variant="outline">{t('active.hiddenBadge')}</Badge> : null}
          {module.readOnly ? <Badge variant="destructive">{t('active.readOnly')}</Badge> : null}
        </div>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {canToggleVisibility(module) ? (
        <div className="mt-auto flex min-h-11 items-center justify-between gap-3 rounded-md border border-border/50 px-3">
          <Label htmlFor={switchId} className="min-h-11 flex-1 cursor-pointer font-normal">
            {t('active.showInMenu')}
            <span className="sr-only">: {name}</span>
          </Label>
          <Switch
            id={switchId}
            data-testid={switchId}
            checked={!module.hidden}
            disabled={!canManage || pending}
            onCheckedChange={(checked) => onToggle(module, checked)}
          />
        </div>
      ) : module.category === 'core' ? (
        <p className="mt-auto text-xs text-muted-foreground">{t('active.coreHint')}</p>
      ) : null}
    </li>
  );
}

/** M09/F2 section 2 "Active modules": entitled modules by category with a "Show in menu" switch (hide ≠ disable). */
export function ActiveModulesSection({
  modules,
  locale,
  canManage,
  pendingKey,
  onToggle,
}: {
  modules: CompanyModuleItem[];
  locale: Locale;
  canManage: boolean;
  pendingKey: string | null;
  onToggle: (module: CompanyModuleItem, show: boolean) => void;
}) {
  const t = modulesText(locale);
  const groups = groupActiveModules(modules);
  return (
    <section className="space-y-4" aria-labelledby="modules-active-title" data-testid="modules-active">
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <h2 id="modules-active-title" className="text-lg font-semibold">
            {t('active.title')}
          </h2>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t('active.description')}
                >
                  <InfoIcon className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('active.description')}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <p className="text-sm text-muted-foreground">{t('active.description')}</p>
        {!canManage ? <p className="text-sm text-muted-foreground">{t('active.adminOnly')}</p> : null}
      </div>
      {groups.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-6 text-center text-sm text-muted-foreground">{t('active.empty')}</p>
      ) : (
        groups.map((group) => (
          <div key={group.category} className="space-y-2">
            <h3 className="text-sm font-medium text-muted-foreground">{t(`categories.${group.category}`)}</h3>
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {group.modules.map((module) => (
                <ModuleCard key={module.key} module={module} locale={locale} canManage={canManage} pending={pendingKey === module.key} onToggle={onToggle} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
