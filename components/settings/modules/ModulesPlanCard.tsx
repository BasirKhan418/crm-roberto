'use client';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { Locale } from '@/components/providers/locale-provider';
import type { CompanyLicence } from '@/hooks/useCompanyModules';
import { formatGb, formatLicenceDate, licenceStatusTone, usageBar, type StatusTone } from '@/lib/modules/modules-page';
import { cn } from '@/lib/utils';

import { modulesText } from './modules-text';

export const TONE_CLASSES: Record<StatusTone, string> = {
  success: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
  info: 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200',
  warning: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
  danger: 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200',
  neutral: 'border-border bg-muted text-foreground',
};

function UsageRow({ id, label, value, used, limit, nearLimit }: { id: string; label: string; value: string; used: number; limit: number | null; nearLimit: string }) {
  const bar = usageBar(used, limit);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span id={`${id}-label`} className="font-medium">
          {label}
        </span>
        <span className={cn('tabular-nums', bar.danger ? 'font-medium text-red-700 dark:text-red-300' : 'text-muted-foreground')} data-testid={`${id}-value`}>
          {value}
          {bar.danger ? <span className="ml-2">({nearLimit})</span> : null}
        </span>
      </div>
      {bar.percent !== null ? (
        <div
          role="progressbar"
          aria-labelledby={`${id}-label`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={bar.percent}
          aria-valuetext={value}
          data-testid={`${id}-bar`}
          data-danger={bar.danger ? 'true' : 'false'}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className={cn('h-full rounded-full', bar.danger ? 'bg-red-600' : 'bg-primary')} style={{ width: `${bar.percent}%` }} />
        </div>
      ) : null}
    </div>
  );
}

/** M09/F2 section 1 "Your plan": plan, status, trial / renewal dates, users and storage usage (red at ≥ 90 %). */
export function ModulesPlanCard({ licence, locale }: { licence: CompanyLicence; locale: Locale }) {
  const t = modulesText(locale);
  const planName = licence.planName ? licence.planName[locale] || licence.planName.en : null;
  const dates = [
    licence.status === 'trialing' ? { key: 'trialEnds', value: formatLicenceDate(licence.trialEndsAt, locale) } : null,
    { key: 'renewal', value: formatLicenceDate(licence.renewalDate, locale) },
    licence.cancelledInGrace || licence.readOnlyWarning ? { key: 'accessEnds', value: formatLicenceDate(licence.accessEndsAt, locale) } : null,
  ].filter((item): item is { key: string; value: string } => Boolean(item?.value));
  const usersValue =
    licence.limits.maxUsers === null ? t('plan.unlimitedUsers', { used: licence.usage.users }) : t('plan.usersValue', { used: licence.usage.users, limit: licence.limits.maxUsers });
  const storageValue =
    licence.limits.storageGb === null
      ? t('plan.unlimitedStorage', { used: formatGb(licence.usage.storageGb, locale) })
      : t('plan.storageValue', { used: formatGb(licence.usage.storageGb, locale), limit: formatGb(licence.limits.storageGb, locale) });

  return (
    <Card data-testid="modules-plan" data-status={licence.status} data-plan={licence.planKey ?? ''}>
      <CardHeader>
        <CardTitle className="text-base">
          <h2>{t('plan.title')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-lg font-semibold" data-testid="modules-plan-name">
            {planName ?? t('plan.noPlan')}
          </p>
          <Badge variant="outline" className={TONE_CLASSES[licenceStatusTone(licence.status)]} data-testid="modules-plan-status">
            <span className="sr-only">{t('plan.status')}: </span>
            {t(`statuses.${licence.status}`)}
          </Badge>
        </div>
        {licence.source === 'legacy' && !planName ? <p className="text-sm text-muted-foreground">{t('plan.legacy')}</p> : null}
        {licence.readOnlyWarning ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {t('plan.readOnlyWarning')}
          </p>
        ) : null}
        {dates.length > 0 ? (
          <dl className="grid gap-3 sm:grid-cols-3">
            {dates.map((item) => (
              <div key={item.key} className="space-y-0.5">
                <dt className="text-xs text-muted-foreground">{t(`plan.${item.key}`)}</dt>
                <dd className="text-sm font-medium" data-testid={`modules-plan-${item.key}`}>
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <UsageRow id="modules-usage-users" label={t('plan.users')} value={usersValue} used={licence.usage.users} limit={licence.limits.maxUsers} nearLimit={t('plan.nearLimit')} />
          <UsageRow
            id="modules-usage-storage"
            label={t('plan.storage')}
            value={storageValue}
            used={licence.usage.storageGb}
            limit={licence.limits.storageGb}
            nearLimit={t('plan.nearLimit')}
          />
        </div>
      </CardContent>
    </Card>
  );
}
