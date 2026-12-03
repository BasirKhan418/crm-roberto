'use client';

import { BarChart3Icon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { UsageMeters } from '@/components/usage/usage-meters';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyUsage } from '@/hooks/useCompanyUsage';
import { translate } from '@/lib/i18n/messages';

/** M06/F5: read-only usage of the caller's company (settings:view, i.e. administrators), on /settings. */
export function CompanyUsageCard() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const allowed = Boolean(user?.modulePermissions?.settings?.canView);
  const { overview, isLoading, error, mutate } = useCompanyUsage(allowed);
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `usage.ui.${key}`, vars);
  if (!allowed) return null;

  return (
    <Card className="border-border/60 bg-card shadow-sm" data-testid="settings-usage-card">
      <CardHeader className="p-5 pb-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
            <BarChart3Icon className="size-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base font-semibold leading-snug">{t('cardTitle')}</CardTitle>
            <CardDescription className="text-sm leading-relaxed">{t('cardDescription')}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-5 pb-5 pt-0">
        {isLoading && !overview ? (
          <div role="status" aria-label={t('loading')} className="space-y-3">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-2 w-full" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-2 w-full" />
          </div>
        ) : error || !overview ? (
          <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
            <span>{t('loadFailed')}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t('period', { period: overview.period })}</p>
            <UsageMeters overview={overview} idPrefix="settings-usage" />
            <p className="text-xs text-muted-foreground">{t('contactAdmin')}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
