'use client';

/**
 * Super Admin → Registrations (/admin/registrations): public sign-ups with their status; in "manual approval" mode the
 * confirmed ones wait here to be approved (workspace created on the free trial) or rejected (optional reason, emailed).
 * API: GET /api/admin/registrations, POST /api/admin/registrations/[id]/{approve,reject}.
 */
import Link from 'next/link';
import { useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';

import { platformMessages } from '@/components/admin/platform/messages';
import { useLocale } from '@/components/providers/locale-provider';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { AdminRequestError, sendAdminJson } from '@/hooks/useAdminCommercial';
import { useAdminRegistrations, type RegistrationView } from '@/hooks/useAdminPlatform';
import { resolveTranslatedText } from '@/lib/i18n/messages';

const STATUS_FILTERS = ['all', 'pending_approval', 'pending_verification', 'approved', 'rejected'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

const statusTone: Record<RegistrationView['status'], string> = {
  pending_verification: 'border-slate-200 bg-slate-50 text-slate-700',
  pending_approval: 'border-amber-200 bg-amber-50 text-amber-800',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  rejected: 'border-rose-200 bg-rose-50 text-rose-800',
};

export default function AdminRegistrationsPage() {
  const { locale } = useLocale();
  const t = platformMessages[locale];
  const [status, setStatus] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const { rows, pagination, pendingApproval, isLoading, error, mutate } = useAdminRegistrations(status, page);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<RegistrationView | null>(null);
  const [reason, setReason] = useState('');
  const rejectOpener = useRef<HTMLElement | null>(null);

  const dateFormat = (value: string | null) => (value ? new Date(value).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : t.common.none);

  function errorText(requestError: unknown) {
    return resolveTranslatedText(
      locale,
      requestError instanceof Error ? requestError.message : undefined,
      t.common.saveError,
      requestError instanceof AdminRequestError ? (requestError.extra as Record<string, string | number>) : undefined
    );
  }

  async function afterChange() {
    await mutate();
    window.dispatchEvent(new Event('admin-sidebar-badges:refresh'));
  }

  async function approve(row: RegistrationView) {
    setBusyId(row.id);
    try {
      await sendAdminJson(`/api/admin/registrations/${row.id}/approve`, 'POST');
      toast.success(t.registrations.approved);
      await afterChange();
    } catch (requestError) {
      toast.error(errorText(requestError));
    } finally {
      setBusyId(null);
    }
  }

  async function reject(row: RegistrationView) {
    setBusyId(row.id);
    try {
      await sendAdminJson(`/api/admin/registrations/${row.id}/reject`, 'POST', { reason: reason.trim() || null });
      toast.success(t.registrations.rejected);
      setRejecting(null);
      setReason('');
      await afterChange();
    } catch (requestError) {
      toast.error(errorText(requestError));
    } finally {
      setBusyId(null);
    }
  }

  const cardClass = 'rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40';

  return (
    <div className="space-y-4">
      <AlertDialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            const opener = rejectOpener.current;
            if (opener?.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t.registrations.rejectTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {rejecting ? `${rejecting.companyName} (${rejecting.email}). ` : ''}
              {t.registrations.rejectDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reject-reason">{t.registrations.rejectReason}</Label>
            <Textarea id="reject-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} rows={3} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyId !== null}
              onClick={(event) => {
                event.preventDefault();
                if (rejecting) void reject(rejecting);
              }}
              data-testid="admin-registration-reject-confirm"
            >
              {t.registrations.reject}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card className={cardClass}>
        <CardHeader className="gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="font-heading text-xl">
                <h2>{t.registrations.title}</h2>
              </CardTitle>
              <CardDescription>{t.registrations.description}</CardDescription>
              {pendingApproval > 0 ? <Badge className="rounded-full bg-amber-100 text-amber-900 hover:bg-amber-100">{t.registrations.pendingCount(pendingApproval)}</Badge> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Select
                value={status}
                onValueChange={(value) => {
                  setStatus(value as StatusFilter);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-10! w-56 rounded-full" aria-label={t.registrations.filter}>
                  <SelectValue placeholder={t.registrations.filter} />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_FILTERS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value === 'all' ? t.registrations.all : t.registrations.statuses[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" variant="outline" className="h-10 rounded-full" onClick={() => void mutate()} disabled={isLoading}>
                <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
                {t.common.refresh}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {isLoading && rows.length === 0 ? (
            <div className="space-y-3" role="status" aria-label={t.common.loading}>
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
            </div>
          ) : error ? (
            <div className="space-y-3">
              <ErrorMessage message={error.message || t.common.loadError} />
              <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
                {t.common.retry}
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <EmptyState message={t.registrations.empty} />
          ) : (
            <ul className="space-y-3">
              {rows.map((row) => (
                <li key={row.id} className="rounded-xl border border-slate-200/80 p-4 dark:border-slate-800/70" data-testid={`admin-registration-${row.id}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-950 dark:text-slate-50">{row.companyName}</p>
                        <Badge variant="outline" className={`rounded-full ${statusTone[row.status]}`}>
                          {t.registrations.statuses[row.status]}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {row.ownerName} · <span className="break-all">{row.email}</span>
                      </p>
                      <dl className="grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                          <dt className="inline">{t.registrations.industry}: </dt>
                          <dd className="inline text-foreground">{row.industryKey ?? t.common.none}</dd>
                        </div>
                        <div>
                          <dt className="inline">{t.registrations.country}: </dt>
                          <dd className="inline text-foreground">{row.country ?? t.common.none}</dd>
                        </div>
                        <div>
                          <dt className="inline">{t.registrations.vat}: </dt>
                          <dd className="inline text-foreground">{row.vatNumber ?? t.common.none}</dd>
                        </div>
                        <div>
                          <dt className="inline">{t.registrations.phone}: </dt>
                          <dd className="inline text-foreground">{row.phone ?? t.common.none}</dd>
                        </div>
                        <div>
                          <dt className="inline">{t.registrations.registeredAt}: </dt>
                          <dd className="inline text-foreground">{dateFormat(row.createdAt)}</dd>
                        </div>
                        <div>
                          <dt className="inline">{t.registrations.verifiedAt}: </dt>
                          <dd className="inline text-foreground">{dateFormat(row.verifiedAt)}</dd>
                        </div>
                        {row.reviewedAt ? (
                          <div>
                            <dt className="inline">{t.registrations.reviewedAt}: </dt>
                            <dd className="inline text-foreground">{dateFormat(row.reviewedAt)}</dd>
                          </div>
                        ) : null}
                        {row.rejectionReason ? (
                          <div className="sm:col-span-2 lg:col-span-3">
                            <dt className="inline">{t.registrations.reason}: </dt>
                            <dd className="inline text-foreground">{row.rejectionReason}</dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {row.status === 'pending_approval' ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            className="h-9 rounded-full"
                            disabled={busyId !== null}
                            onClick={(event) => {
                              rejectOpener.current = event.currentTarget;
                              setReason('');
                              setRejecting(row);
                            }}
                          >
                            <X className="size-4" />
                            {t.registrations.reject}
                          </Button>
                          <Button type="button" className="h-9 rounded-full" disabled={busyId !== null} onClick={() => void approve(row)} data-testid={`admin-registration-approve-${row.id}`}>
                            <Check className="size-4" />
                            {t.registrations.approve}
                          </Button>
                        </>
                      ) : null}
                      {row.companyId ? (
                        <Button asChild variant="outline" className="h-9 rounded-full">
                          <Link href={`/admin/companies/${row.companyId}`}>
                            <ArrowUpRight className="size-4" />
                            {t.registrations.openCompany}
                          </Link>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {pagination && pagination.pages > 1 ? (
            <div className="flex items-center justify-between gap-2 pt-2 text-sm text-muted-foreground">
              <span>{t.registrations.page(pagination.page, pagination.pages)}</span>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" className="h-9 rounded-full" disabled={isLoading || pagination.page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>
                  <ChevronLeft className="size-4" />
                  {t.registrations.previous}
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-9 rounded-full" disabled={isLoading || pagination.page >= pagination.pages} onClick={() => setPage((current) => current + 1)}>
                  {t.registrations.next}
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
