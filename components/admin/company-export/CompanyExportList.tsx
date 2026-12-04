'use client';

/**
 * M10/F1: latest exports of a company: a table from 768 px up, a card list on phones (360 px, no horizontal scroll);
 * only one of the two is rendered (useIsMobile, like /admin/subscriptions), so every data-testid is unique.
 * "Download" is a link to the 302 route (GET …/exports/[exportId]/download), enabled only when ready and not expired.
 */
import { Download } from 'lucide-react';

import { ExportStatusBadge } from '@/components/admin/company-export/ExportStatusBadge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AdminCompanyExport } from '@/hooks/useAdminCompanyExports';
import { useIsMobile } from '@/hooks/use-mobile';
import { canDownloadExport, formatExportDate, formatExportSize } from '@/lib/exports/export-ui';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';

type Props = { companyId: string; items: AdminCompanyExport[]; locale: 'en' | 'fr' };

function labelsFor(locale: 'en' | 'fr') {
  return (key: string, values?: Record<string, string | number>) => translate(locale, `adminCompanyExport.${key}`, values);
}

function DownloadButton({ companyId, item, locale }: { companyId: string; item: AdminCompanyExport; locale: 'en' | 'fr' }) {
  const t = labelsFor(locale);
  const label = t('downloadLabel', { date: formatExportDate(item.createdAt, locale) });
  if (!canDownloadExport(item)) {
    return (
      <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-xl" disabled data-testid="admin-company-export-download" aria-label={label}>
        <Download className="size-4" aria-hidden="true" />
        {t('download')}
      </Button>
    );
  }
  return (
    <Button asChild variant="outline" size="sm" className="min-h-11 rounded-xl">
      <a href={`/api/admin/companies/${companyId}/exports/${item.id}/download`} data-testid="admin-company-export-download" aria-label={label}>
        <Download className="size-4" aria-hidden="true" />
        {t('download')}
      </a>
    </Button>
  );
}

function Contents({ item, locale }: { item: AdminCompanyExport; locale: 'en' | 'fr' }) {
  const t = labelsFor(locale);
  const parts = [
    item.status === 'ready' || item.status === 'expired' ? t('documents', { count: item.totalDocuments }) : null,
    item.includeFiles ? t('withFiles') : t('withoutFiles'),
  ];
  return <span>{parts.filter(Boolean).join(' · ')}</span>;
}

function Detail({ item, locale }: { item: AdminCompanyExport; locale: 'en' | 'fr' }) {
  const t = labelsFor(locale);
  if (item.status === 'failed' && item.error) {
    return <p className="text-xs text-red-700 dark:text-red-300">{resolveTranslatedText(locale, item.error, t('errors.buildFailed'))}</p>;
  }
  if (item.status === 'ready' && item.expiresAt) {
    return <p className="text-xs text-slate-600 dark:text-slate-300">{t('expiresOn', { date: formatExportDate(item.expiresAt, locale) })}</p>;
  }
  return null;
}

export function CompanyExportList({ companyId, items, locale }: Props) {
  const t = labelsFor(locale);
  const isMobile = useIsMobile();
  const requester = (item: AdminCompanyExport) => item.requestedBy.name || item.requestedBy.email || t('unknownAdmin');
  const size = (item: AdminCompanyExport) => (item.status === 'ready' || item.status === 'expired' ? formatExportSize(item.sizeBytes, locale) : '-');

  if (!isMobile) {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('date')}</TableHead>
            <TableHead>{t('requestedBy')}</TableHead>
            <TableHead>{t('statusLabel')}</TableHead>
            <TableHead>{t('size')}</TableHead>
            <TableHead>{t('contents')}</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">{t('download')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id} data-testid="admin-company-export-row" data-export-id={item.id}>
              <TableCell className="whitespace-nowrap">{formatExportDate(item.createdAt, locale)}</TableCell>
              <TableCell className="max-w-48 truncate">{requester(item)}</TableCell>
              <TableCell>
                <div className="space-y-1">
                  <ExportStatusBadge status={item.status} locale={locale} />
                  <Detail item={item} locale={locale} />
                </div>
              </TableCell>
              <TableCell className="whitespace-nowrap">{size(item)}</TableCell>
              <TableCell>
                <Contents item={item} locale={locale} />
              </TableCell>
              <TableCell className="text-right">
                <DownloadButton companyId={companyId} item={item} locale={locale} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  return (
    <ul className="space-y-2" aria-label={t('title')} data-testid="admin-company-export-cards">
      {items.map((item) => (
        <li
          key={item.id}
          className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800/70 dark:bg-slate-900/30"
          data-testid="admin-company-export-card-item"
          data-export-id={item.id}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-50">{formatExportDate(item.createdAt, locale)}</span>
            <ExportStatusBadge status={item.status} locale={locale} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-600 dark:text-slate-300">{t('requestedBy')}</dt>
            <dd className="min-w-0 break-words">{requester(item)}</dd>
            <dt className="text-slate-600 dark:text-slate-300">{t('size')}</dt>
            <dd>{size(item)}</dd>
            <dt className="text-slate-600 dark:text-slate-300">{t('contents')}</dt>
            <dd className="min-w-0 break-words">
              <Contents item={item} locale={locale} />
            </dd>
          </dl>
          <Detail item={item} locale={locale} />
          <div className="[&>*]:w-full">
            <DownloadButton companyId={companyId} item={item} locale={locale} />
          </div>
        </li>
      ))}
    </ul>
  );
}
