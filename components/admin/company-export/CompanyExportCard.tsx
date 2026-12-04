'use client';

/**
 * M10/F1: "Data export" card of /admin/companies/[id]: request button + dialog, latest exports (polled every 5 s while
 * one is queued or running), loading skeleton, empty state, error + retry.
 */
import { Archive, RefreshCw } from 'lucide-react';

import { CompanyExportList } from '@/components/admin/company-export/CompanyExportList';
import { RequestExportDialog } from '@/components/admin/company-export/RequestExportDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAdminCompanyExports } from '@/hooks/useAdminCompanyExports';
import { translate } from '@/lib/i18n/messages';

export function CompanyExportCard({ companyId, locale }: { companyId: string; locale: 'en' | 'fr' }) {
  const { items, isLoading, error, mutate } = useAdminCompanyExports(companyId || null);
  const t = (key: string) => translate(locale, `adminCompanyExport.${key}`);

  return (
    <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40" data-testid="admin-company-export-card">
      <CardHeader className="gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <CardTitle className="flex items-center gap-2 font-heading text-xl">
              <Archive className="size-5 text-blue-600" aria-hidden="true" />
              {t('title')}
            </CardTitle>
            <CardDescription>{t('description')}</CardDescription>
          </div>
          <RequestExportDialog companyId={companyId} locale={locale} onRequested={() => void mutate()} />
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2" role="status" aria-label={t('title')}>
            <Skeleton className="h-11 w-full rounded-xl" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200" role="alert">
            <span>{t('loadError')}</span>
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()}>
              <RefreshCw className="size-4" aria-hidden="true" />
              {t('retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300" data-testid="admin-company-export-empty">
            {t('empty')}
          </p>
        ) : (
          <CompanyExportList companyId={companyId} items={items} locale={locale} />
        )}
      </CardContent>
    </Card>
  );
}
