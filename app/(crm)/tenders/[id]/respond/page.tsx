'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { ArrowLeftIcon, Loader2Icon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { RespondWorkspace } from '@/components/tenders/respond/RespondWorkspace';
import { FALLBACK_VAT_RATE } from '@/components/tenders/validate-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyDefaults } from '@/hooks/useCompanyDefaults';
import { isTenderPolling } from '@/hooks/useTenders';
import { useTender } from '@/hooks/useTender';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

/**
 * Client spec 21 Dec 2026 §2.4: « Chiffrer l'appel d'offres » — pricing on the original document, priced bordereau, offer
 * letter, answer to the general contractor, then « Marquer comme accepté » → « Convertir en devis » (§2.5).
 */
export default function TenderRespondPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? null;
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.respond.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();
  const access = (moduleKey: 'tenders' | 'quotes' | 'projects' | 'settings', action: 'view' | 'create' | 'edit') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = canAccessCrmPath('/tenders', user?.role, user?.modulePermissions, user?.featureFlags);
  const { tender, isLoading, fresh, error, mutate } = useTender(canView && !authLoading ? id : null);
  const { data: defaults } = useCompanyDefaults(canView && access('settings', 'view'));

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = tender?.title ?? t('title');
  const back = (
    <Link href="/tenders" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-3.5" aria-hidden />
      {t('back')}
    </Link>
  );

  if (authLoading || (canView && ((isLoading && !tender) || (tender && !fresh && !error)))) {
    return (
      <CrmShell title={title}>
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-[60vh] w-full rounded-2xl" />
        </div>
      </CrmShell>
    );
  }
  if (!canView) return null;
  if (error || !tender) {
    return (
      <CrmShell title={title}>
        <div className="space-y-3">
          {back}
          <ErrorMessage message={error?.status === 404 ? translate(locale, 'tenders.notFound') : t('loadFailed')} />
          {error?.status === 404 ? null : (
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('reload')}
            </Button>
          )}
        </div>
      </CrmShell>
    );
  }
  // The answer needs the extracted positions: while reading (or after a failure) the review page says what happens.
  if (isTenderPolling(tender.status) || tender.status === 'failed') {
    return (
      <CrmShell title={title}>
        <div className="mx-auto max-w-xl space-y-4 py-6">
          {back}
          <div className="flex items-center gap-2 rounded-2xl border bg-card p-5">
            {isTenderPolling(tender.status) ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            <p className="text-sm">{t('notReady')}</p>
          </div>
          <Button asChild variant="outline">
            <Link href={`/tenders/${tender._id}/review`}>{t('checkLines')}</Link>
          </Button>
        </div>
      </CrmShell>
    );
  }

  return (
    <CrmShell title={title}>
      <div className="mb-2">{back}</div>
      <RespondWorkspace
        key={tender._id}
        tender={tender}
        locale={locale}
        canEdit={access('tenders', 'edit')}
        canConvert={access('tenders', 'create') && access('quotes', 'create')}
        canViewQuotes={access('quotes', 'view')}
        canViewProjects={access('projects', 'view')}
        defaultVatRate={defaults?.defaults.defaultVatRate ?? FALLBACK_VAT_RATE}
        defaultPaymentTerms={defaults?.defaults.paymentTermsText?.[locale] ?? null}
        onReload={async () => {
          await mutate();
        }}
      />
    </CrmShell>
  );
}
