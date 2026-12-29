'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { DownloadIcon, PlusIcon, SearchIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { TenderDeadlineBadge, TenderResponseBadge } from '@/components/tenders/TenderResponseBadge';
import { TenderSourceLabel, TenderStatusBadge } from '@/components/tenders/TenderStatusBadge';
import { TenderUploadDialog } from '@/components/tenders/tender-upload-dialog';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useTenders, type TenderListItem } from '@/hooks/useTenders';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import { TENDER_STATUSES, type TenderStatus } from '@/lib/tenders/constants';
import { effectiveResponseStatus, type TenderResponseStatus } from '@/lib/tenders/response';

const PAGE_SIZE = 20;

/**
 * Where a tender row leads: its quote once validated; « Chiffrer l'appel d'offres » once the positions are read (client spec
 * 21 Dec 2026 §2.1: two steps, the answer before the quote); otherwise the review screen (progress / failure).
 */
function tenderHref(tender: TenderListItem): string {
  if (tender.status === 'validated' && tender.quoteId) return `/quotes/${tender.quoteId}`;
  return canRespond(tender) ? `/tenders/${tender._id}/respond` : `/tenders/${tender._id}/review`;
}

function canRespond(tender: TenderListItem): boolean {
  return tender.status === 'review' && (tender.stats?.itemCount ?? 1) > 0;
}

function responseStatusOf(tender: TenderListItem): TenderResponseStatus {
  return effectiveResponseStatus({ responseStatus: tender.responseStatus ?? null, quoteId: tender.quoteId });
}

export default function TendersPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.ui.${key}`, vars);
  // Client spec 21 Dec 2026 §2.1 / §2.2: where the answer stands, and the deadline while it is still open.
  const responseBadges = (tender: TenderListItem) =>
    tender.status === 'review' || tender.status === 'validated' ? (
      <span className="flex flex-wrap gap-1">
        <TenderResponseBadge status={responseStatusOf(tender)} />
        <TenderDeadlineBadge deadline={tender.response?.submissionDeadline ? tender.response.submissionDeadline.slice(0, 10) : null} status={responseStatusOf(tender)} />
      </span>
    ) : null;
  const { user, loading: authLoading } = useAuthMe();
  const canView = canAccessCrmPath('/tenders', user?.role, user?.modulePermissions, user?.featureFlags);
  const canCreate = canView && hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'tenders', action: 'create' });
  const canViewProjects = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'view' });

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<TenderStatus | 'checked' | ''>('');
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(false);

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { tenders, pagination, isLoading, error, mutate } = useTenders({ search, status: status === 'checked' ? 'review' : status, check: status === 'review' ? 'to_check' : status === 'checked' ? 'checked' : '', page, limit: PAGE_SIZE }, canView && !authLoading);
  const hasFilters = Boolean(search || status);
  const title = translate(locale, 'tenders.title');

  if (authLoading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView) return null;

  const rowsText = (tender: TenderListItem) =>
    tender.stats?.rowCount ? t(tender.stats.sectionCount === 1 ? 'rowsCountOneSection' : 'rowsCount', { items: tender.stats.itemCount ?? 0, sections: tender.stats.sectionCount ?? 0 }) : t('notSet');
  const originalLink = (tender: TenderListItem) => (
    <Button asChild variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
      <a href={`/api/tenders/${tender._id}/original?download=1`} aria-label={t('downloadOriginalLabel', { title: tender.title })} data-testid={`tender-original-${tender._id}`}>
        <DownloadIcon className="size-4" aria-hidden />
        {t('downloadOriginal')}
      </a>
    </Button>
  );

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
          {canCreate ? (
            <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setUploadOpen(true)} data-testid="tender-upload-open">
              <PlusIcon className="size-4" aria-hidden />
              {t('upload')}
            </Button>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="tender-search">{t('search')}</Label>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                id="tender-search"
                className="h-10 pl-9"
                value={searchInput}
                maxLength={100}
                placeholder={t('searchPlaceholder')}
                onChange={(event) => setSearchInput(event.target.value)}
                data-testid="tender-search"
              />
            </div>
          </div>
          <div className="space-y-1.5 sm:w-56">
            <Label htmlFor="tender-status-filter">{t('statusFilter')}</Label>
            <select
              id="tender-status-filter"
              className="h-10 w-full rounded-md border bg-background px-2 text-sm"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as TenderStatus | 'checked' | '');
                setPage(1);
              }}
              data-testid="tender-status-filter"
            >
              <option value="">{t('allStatuses')}</option>
              {TENDER_STATUSES.filter((value) => value !== 'uploaded').flatMap((value) => [
                <option key={value} value={value}>
                  {value === 'extracting' ? t('extractingFilter') : translate(locale, `tenders.statuses.${value}`)}
                </option>,
                // Client report 28 Dec 2026 BUG-02: « À vérifier » lists only the tenders with lines left to check.
                ...(value === 'review' ? [<option key="checked" value="checked">{t('checkedBadge')}</option>] : []),
              ])}
            </select>
          </div>
        </div>

        {error ? (
          <div className="space-y-2">
            <ErrorMessage message={t('loadFailed')} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading && tenders.length === 0 ? (
          <div className="space-y-2" aria-busy="true">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : tenders.length === 0 ? (
          <EmptyState message={hasFilters ? t('emptyFiltered') : t('empty')} actionLabel={!hasFilters && canCreate ? t('uploadFirst') : undefined} onAction={() => setUploadOpen(true)} />
        ) : (
          <>
            {isMobile ? (
              <ul className="space-y-3" data-testid="tender-cards">
                {tenders.map((tender) => (
                  <li key={tender._id} data-testid={`tender-row-${tender._id}`} className="space-y-2 rounded-2xl border bg-card p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={tenderHref(tender)} className="min-w-0 hover:text-primary">
                        <p className="line-clamp-2 text-sm font-semibold break-words" title={tender.title}>{tender.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{tender.client?.name || tender.original.fileName}</p>
                      </Link>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <TenderStatusBadge status={tender.status} progress={tender.extraction?.progress} stats={tender.stats ?? null} settled={tender.responseStatus === 'accepted'} testId={`tender-status-${tender._id}`} />
                        {responseBadges(tender)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <TenderSourceLabel sourceType={tender.sourceType} />
                      <span>{rowsText(tender)}</span>
                      {tender.stats?.issueCount ? <span className="font-medium text-amber-800 dark:text-amber-200">{t('issuesCount', { count: tender.stats.issueCount })}</span> : null}
                      <span>{formatDay(locale, tender.createdAt)}</span>
                    </div>
                    <div className="flex gap-2">
                      <Button asChild variant="outline" size="sm" className="min-h-11 flex-1">
                        <Link href={tenderHref(tender)}>{tender.status === 'validated' && tender.quoteId ? t('openQuote') : canRespond(tender) ? translate(locale, 'tenderResponse.respond.title') : t('openReview')}</Link>
                      </Button>
                      {originalLink(tender)}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="overflow-x-auto rounded-xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('colTitle')}</TableHead>
                      <TableHead>{t('colClient')}</TableHead>
                      <TableHead>{t('colSource')}</TableHead>
                      <TableHead>{t('colStatus')}</TableHead>
                      <TableHead>{t('colRows')}</TableHead>
                      <TableHead>{t('colCreated')}</TableHead>
                      <TableHead className="text-right">{t('colActions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tenders.map((tender) => (
                      <TableRow key={tender._id} data-testid={`tender-row-${tender._id}`}>
                        <TableCell className="max-w-72">
                          <Link href={tenderHref(tender)} className="line-clamp-2 font-semibold break-words whitespace-normal hover:text-primary" title={tender.title}>
                            {tender.title}
                          </Link>
                          <span className="block truncate text-xs text-muted-foreground" title={tender.original.fileName}>{tender.original.fileName}</span>
                        </TableCell>
                        <TableCell className="max-w-48 break-words whitespace-normal">{tender.client?.name || t('notSet')}</TableCell>
                        <TableCell>
                          <TenderSourceLabel sourceType={tender.sourceType} />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <TenderStatusBadge status={tender.status} progress={tender.extraction?.progress} stats={tender.stats ?? null} settled={tender.responseStatus === 'accepted'} testId={`tender-status-${tender._id}`} />
                            {responseBadges(tender)}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          {rowsText(tender)}
                          {tender.stats?.issueCount ? <span className="block font-medium text-amber-800 dark:text-amber-200">{t('issuesCount', { count: tender.stats.issueCount })}</span> : null}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs">{formatDay(locale, tender.createdAt)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button asChild variant="outline" size="sm">
                            <Link href={tenderHref(tender)}>{tender.status === 'validated' && tender.quoteId ? t('openQuote') : canRespond(tender) ? translate(locale, 'tenderResponse.respond.title') : t('openReview')}</Link>
                          </Button>
                          {originalLink(tender)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {pagination ? (
              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                  {t('page', { page: pagination.page, pages: Math.max(pagination.totalPages, 1) })} · {t('total', { count: pagination.total })}
                </p>
                <div className="flex w-full gap-2 sm:w-auto">
                  <Button variant="outline" size="sm" className="flex-1 sm:flex-none" disabled={pagination.page <= 1} onClick={() => setPage((value) => value - 1)}>
                    {t('previous')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 sm:flex-none"
                    disabled={pagination.totalPages === 0 || pagination.page >= pagination.totalPages}
                    onClick={() => setPage((value) => value + 1)}
                  >
                    {t('next')}
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      {uploadOpen ? <TenderUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} canViewProjects={canViewProjects} onUploaded={() => mutate()} /> : null}
    </CrmShell>
  );
}
