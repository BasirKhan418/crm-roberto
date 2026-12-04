'use client';

/**
 * M09 (lead): module requests sent by companies from Settings → Modules (M09-D13, GET /api/admin/module-requests).
 * Shown on /admin/modules; the admin sidebar badge counts the last 30 days. M11 turns a request into the Stripe
 * add-on checkout.
 */
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';

import type { CommercialMessages } from '@/components/admin/commercial/messages';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useAdminModuleRequests, type AdminModule } from '@/hooks/useAdminCommercial';
import { moduleLabel } from '@/lib/modules/admin-commercial-ui';


export function ModuleRequestsCard({ locale, t, modules }: { locale: 'en' | 'fr'; t: CommercialMessages; modules: AdminModule[] }) {
  const { requests, isLoading, error, mutate } = useAdminModuleRequests();
  const dateFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Card data-testid="admin-module-requests" className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="font-heading text-xl">
            <h2>{t.moduleRequests.title}</h2>
          </CardTitle>
          <CardDescription>{t.moduleRequests.description}</CardDescription>
        </div>
        <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => void mutate()}>
          <RefreshCw className="size-4" aria-hidden="true" />
          {t.common.refresh}
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading && requests.length === 0 ? (
          <div className="space-y-2" role="status" aria-label={t.common.loading}>
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
          </div>
        ) : error ? (
          <div className="space-y-3">
            <ErrorMessage message={error.message || t.common.loadError} />
            <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
              {t.common.retry}
            </Button>
          </div>
        ) : requests.length === 0 ? (
          <EmptyState message={t.moduleRequests.empty} />
        ) : (
          <ul className="space-y-2" aria-label={t.moduleRequests.listLabel}>
            {requests.map((request) => {
              const requester = request.requestedBy?.name || request.requestedBy?.email || '—';
              return (
                <li
                  key={request.id}
                  data-testid={`admin-module-request-${request.id}`}
                  className="space-y-1 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {moduleLabel(request.moduleKey, modules, locale)}
                      <span className="text-slate-600 dark:text-slate-300"> · {request.companyName || request.companySlug || request.companyId}</span>
                    </p>
                    <time className="text-xs text-slate-600 dark:text-slate-300" dateTime={request.requestedAt}>
                      {dateFormat.format(new Date(request.requestedAt))}
                    </time>
                  </div>
                  <p className="text-slate-700 dark:text-slate-200">
                    {t.moduleRequests.requestedBy}: {requester}
                  </p>
                  <p className="break-words text-slate-700 dark:text-slate-200">{request.message || t.moduleRequests.noMessage}</p>
                  {request.companyId ? (
                    <Link
                      href={`/admin/companies/${request.companyId}`}
                      className="inline-flex min-h-11 items-center text-sm font-medium text-blue-700 underline-offset-4 hover:underline sm:min-h-0 dark:text-blue-300"
                    >
                      {t.moduleRequests.openCompany}
                      <span className="sr-only">: {request.companyName}</span>
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
