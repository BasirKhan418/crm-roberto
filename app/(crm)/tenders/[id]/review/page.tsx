'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ArrowLeftIcon, DownloadIcon, Loader2Icon, RotateCcwIcon, SendIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { ReviewWorkspace } from '@/components/tenders/review-workspace';
import { TenderStatusBadge } from '@/components/tenders/TenderStatusBadge';
import { FALLBACK_VAT_RATE } from '@/components/tenders/validate-dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyDefaults } from '@/hooks/useCompanyDefaults';
import { isTenderPolling } from '@/hooks/useTenders';
import { useTender } from '@/hooks/useTender';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

export default function TenderReviewPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? null;
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.review.ui.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();
  const access = (moduleKey: 'tenders' | 'quotes' | 'projects' | 'settings', action: 'view' | 'create' | 'edit' | 'delete') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = canAccessCrmPath('/tenders', user?.role, user?.modulePermissions, user?.featureFlags);
  const { tender, liveStatus, progress, isLoading, fresh, error, mutate } = useTender(canView && !authLoading ? id : null);
  const { data: defaults } = useCompanyDefaults(canView && access('settings', 'view'));
  const [reloads, setReloads] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = tender?.title ?? translate(locale, 'tenders.entityName');
  if (authLoading || (canView && ((isLoading && !tender) || (tender && !fresh && !error)))) {
    return (
      <CrmShell title={title}>
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-10 w-72 rounded-xl" />
          <Skeleton className="h-[60vh] w-full rounded-2xl" />
        </div>
      </CrmShell>
    );
  }
  if (!canView) return null;

  const back = (
    <Link href="/tenders" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-3.5" aria-hidden />
      {t('back')}
    </Link>
  );
  const download = (
    <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
      <a href={`/api/tenders/${id}/original?download=1`} data-testid="review-download-original">
        <DownloadIcon className="size-4" aria-hidden />
        {t('downloadOriginal')}
      </a>
    </Button>
  );

  if (error || !tender) {
    return (
      <CrmShell title={title}>
        <div className="space-y-3">
          {back}
          <ErrorMessage message={error?.status === 404 ? translate(locale, 'tenders.notFound') : t('loadFailed')} />
          {error?.status === 404 ? null : (
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retryLoad')}
            </Button>
          )}
        </div>
      </CrmShell>
    );
  }

  // Client report I9: an import can be deleted (a validated one cannot: it made a quote).
  async function removeImport() {
    setDeleting(true);
    const result = await sendBusinessRequest(`/api/tenders/${id}`, 'DELETE');
    setDeleting(false);
    setDeleteOpen(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    router.push('/tenders');
  }

  const canDelete = access('tenders', 'delete') && tender.status !== 'validated';
  const deleteButton = canDelete ? (
    <Button type="button" variant="outline" className="min-h-11 text-destructive sm:min-h-9" disabled={deleting} onClick={() => setDeleteOpen(true)} data-testid="review-delete">
      <Trash2Icon className="size-4" aria-hidden />
      {t('deleteImport')}
    </Button>
  ) : null;
  const deleteDialog = (
    <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
      <AlertDialogContent data-testid="review-delete-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('deleteImportTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('deleteImportBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('deleteImportCancel')}</AlertDialogCancel>
          <AlertDialogAction
            data-testid="review-delete-confirm"
            onClick={(event) => {
              event.preventDefault();
              void removeImport();
            }}
          >
            {t('deleteImportConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  async function retry() {
    setRetrying(true);
    const result = await sendBusinessRequest(`/api/tenders/${id}/retry`, 'POST', {});
    setRetrying(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('retried'));
    await mutate();
  }

  const status = isTenderPolling(tender.status) ? (liveStatus ?? tender.status) : tender.status;

  // M04-D38: the workspace keeps its lines from its first render, so it mounts only once the reloaded detail (with
  // the extracted rows) has left the polling states, not as soon as the live status says "review".
  if (isTenderPolling(tender.status)) {
    return (
      <CrmShell title={title}>
        <div className="mx-auto max-w-xl space-y-4 py-6">
          {back}
          <h1 className="font-heading text-xl font-bold tracking-tight">{tender.title}</h1>
          <div className="space-y-2 rounded-2xl border bg-card p-5" aria-live="polite" data-testid="review-extracting">
            <div className="flex items-center gap-2">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              <p className="text-sm font-medium">{t('extracting', { percent: Math.round(progress) })}</p>
              <span className="flex-1" />
              <TenderStatusBadge status={status} progress={progress} />
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label={t('extracting', { percent: Math.round(progress) })}>
              <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.max(4, progress)}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{t('extractingHint')}</p>
          </div>
          {download}
        </div>
      </CrmShell>
    );
  }

  // Client report I9: read without any article (« Échec de lecture » in the list) = a failure, not an empty review.
  const noArticles = tender.status === 'review' && !tender.rows.some((row) => row.kind === 'item');
  if (tender.status === 'failed' || noArticles) {
    return (
      <CrmShell title={title}>
        <div className="mx-auto max-w-xl space-y-4 py-6">
          {back}
          <h1 className="font-heading text-xl font-bold tracking-tight">{tender.title}</h1>
          <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 p-5 dark:border-rose-900 dark:bg-rose-950/40" data-testid="review-failed">
            <h2 className="text-sm font-semibold">{noArticles ? t('noArticlesTitle') : t('failedTitle')}</h2>
            <p className="text-sm">
              {noArticles ? t('noArticlesBody') : resolveTranslatedText(locale, tender.extraction.error, translate(locale, 'tenders.errors.extraction_failed'))}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {access('tenders', 'edit') ? (
              <Button type="button" className="min-h-11 sm:min-h-9" disabled={retrying} onClick={() => void retry()} data-testid="review-retry">
                {retrying ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <RotateCcwIcon className="size-4" aria-hidden />}
                {t('retry')}
              </Button>
            ) : null}
            {download}
            {deleteButton}
          </div>
          {deleteDialog}
        </div>
      </CrmShell>
    );
  }

  return (
    <CrmShell title={title}>
      <div className="mb-2 flex flex-wrap justify-end gap-2">
        {/* Client spec 21 Dec 2026 §2.1: the answer to the general contractor comes before the quote. */}
        {tender.status === 'review' ? (
          <Button asChild className="min-h-11 sm:min-h-9">
            <Link href={`/tenders/${tender._id}/respond`} data-testid="review-respond">
              <SendIcon className="size-4" aria-hidden />
              {translate(locale, 'tenderResponse.respond.title')}
            </Link>
          </Button>
        ) : null}
        {deleteButton}
      </div>
      {deleteDialog}
      {tender.status === 'validated' ? (
        <div className="mb-3 flex flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900 dark:bg-emerald-950/40" data-testid="review-validated">
          <div>
            <p className="text-sm font-semibold">{t('validatedTitle')}</p>
            <p className="text-xs">{t('validatedBody')}</p>
          </div>
          {tender.quoteId && access('quotes', 'view') ? (
            <Button asChild className="min-h-11 sm:min-h-9">
              <Link href={`/quotes/${tender.quoteId}`} data-testid="review-open-quote">{t('openQuote')}</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      <ReviewWorkspace
        key={`${tender._id}:${reloads}`}
        tender={tender}
        locale={locale}
        canEdit={access('tenders', 'edit')}
        canValidate={access('tenders', 'create') && access('quotes', 'create')}
        canViewProjects={access('projects', 'view')}
        defaultVatRate={defaults?.defaults.defaultVatRate ?? FALLBACK_VAT_RATE}
        defaultPaymentTerms={defaults?.defaults.paymentTermsText?.[locale] ?? null}
        respondHref={tender.status === 'review' ? `/tenders/${tender._id}/respond` : undefined}
        onReload={async () => {
          await mutate();
          setReloads((value) => value + 1);
        }}
      />
    </CrmShell>
  );
}
