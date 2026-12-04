'use client';

import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import type { Locale } from '@/components/providers/locale-provider';
import { toggleKey } from '@/lib/templates/template-editor';

import type { AdminModuleOption } from './template-admin-api';
import { templateAdminMessages } from './template-admin-text';

const CATEGORY_ORDER = ['core', 'addon', 'premium', 'other'];

/** M09/F5 "Modules" tab: suggested modules checklist (suggestions only, never entitlements). */
export function TemplateModulesTab({
  moduleKeys,
  modules,
  isLoading,
  loadFailed,
  locale,
  errors,
  onChange,
}: {
  moduleKeys: string[];
  modules: AdminModuleOption[];
  isLoading: boolean;
  loadFailed: boolean;
  locale: Locale;
  errors: Record<string, string>;
  onChange: (moduleKeys: string[]) => void;
}) {
  const t = templateAdminMessages[locale].modules;
  const known = new Set(modules.map((module) => module.key));
  const options = [
    ...[...modules].sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key)),
    ...moduleKeys.filter((key) => !known.has(key)).map((key) => ({ key, name: { en: key, fr: key }, category: 'other', isActive: false, sortOrder: 0 })),
  ];
  const groups = CATEGORY_ORDER.map((category) => ({ category, items: options.filter((option) => (CATEGORY_ORDER.includes(option.category) ? option.category : 'other') === category) })).filter(
    (group) => group.items.length > 0
  );
  const moduleErrors = Object.entries(errors).filter(([path]) => path.startsWith('moduleKeys'));

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.description}</p>
      {isLoading ? (
        <div className="space-y-2" role="status" aria-label={t.description}>
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : (
        <>
          {loadFailed ? <ErrorMessage message={t.loadError} /> : null}
          {groups.map((group) => (
            <fieldset key={group.category} className="space-y-2">
              <legend className="text-sm font-medium">{t.categories[group.category]}</legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((option) => {
                  const id = `tpl-module-${option.key}`;
                  return (
                    <div key={option.key} className="flex min-h-11 items-center gap-2 rounded-md border border-border/50 px-3">
                      <Checkbox id={id} data-testid={id} checked={moduleKeys.includes(option.key)} onCheckedChange={(checked) => onChange(toggleKey(moduleKeys, option.key, checked === true))} />
                      <Label htmlFor={id} className="min-h-11 flex-1 cursor-pointer font-normal">
                        {option.name[locale] || option.name.en}
                        {!known.has(option.key) ? <span className="ml-1 text-xs text-muted-foreground">({t.unknown})</span> : null}
                      </Label>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </>
      )}
      {moduleErrors.length > 0 ? <p className="text-xs text-destructive">{[...new Set(moduleErrors.map(([, message]) => message))].join(' · ')}</p> : null}
    </div>
  );
}
