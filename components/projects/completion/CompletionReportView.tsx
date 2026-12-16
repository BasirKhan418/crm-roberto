'use client';

import { useState } from 'react';

import { CheckCircle2Icon, Loader2Icon, Undo2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { CompletionPhotoPicker, type PhotoGroups } from '@/components/projects/completion/CompletionPhotoPicker';
import { CompletionAmendmentList, CompletionSection, CompletionRestitution, CompletionWorkTable, useCompletionT, formatCompletionDay, formatInstant } from '@/components/projects/completion/completion-shared';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { apiMessageText } from '@/hooks/business-query';
import { completionApi, type CompletionReport } from '@/hooks/useCompletionReports';
import { COMPLETION_MEDIA_MAX } from '@/lib/construction/constants';
import type { TranslationLocale } from '@/lib/i18n/messages';

/**
 * M07/F4: read-only report (sent, signed, refused, superseded, or a draft for a user without completion:edit). A SIGNED
 * report shows its signature and lets a manager resolve each open reservation (the signed PDF never changes).
 */
export function CompletionReportView({
  projectId,
  report,
  groups,
  locale,
  canResolve,
  onChanged,
}: {
  projectId: string;
  report: CompletionReport;
  groups: PhotoGroups;
  locale: TranslationLocale;
  canResolve: boolean;
  onChanged: () => Promise<unknown> | void;
}) {
  const t = useCompletionT(locale);
  const [resolving, setResolving] = useState<string | null>(null);
  // Client report 16 Dec 2026: lifting a reservation (or undoing it) is confirmed first, and can be undone.
  const [pending, setPending] = useState<{ id: string; description: string; undo: boolean } | null>(null);

  async function applyPending() {
    if (!pending) return;
    const { id, undo } = pending;
    setResolving(id);
    const result = undo
      ? await completionApi.reopenReservation(projectId, report._id, id)
      : await completionApi.resolveReservation(projectId, report._id, id);
    setResolving(null);
    setPending(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t(undo ? 'reservations.unresolvedToast' : 'reservations.resolvedToast'));
    await onChanged();
  }

  const signature = report.signature;
  return (
    <div className="space-y-6" data-testid="completion-report-view">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('fields.completionDate')}</dt>
          <dd className="font-medium">{formatCompletionDay(locale, report.completionDate)}</dd>
        </div>
        {report.status === 'sent' ? (
          <div>
            <dt className="text-muted-foreground">{t('sent.to')}</dt>
            <dd className="font-medium break-words">{report.sentTo.join(', ') || '—'}</dd>
            <dd className="text-xs text-muted-foreground">{t('sent.expires', { date: formatInstant(locale, signature.tokenExpiresAt) })}</dd>
          </div>
        ) : null}
        {report.summary ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t('fields.summary')}</dt>
            <dd className="whitespace-pre-wrap break-words">{report.summary}</dd>
          </div>
        ) : null}
      </dl>

      {report.status === 'signed' ? (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-50" data-testid="completion-signature-info">
          <p className="font-medium">{t('signed.by', { name: signature.signerName ?? '—' })}</p>
          <p>{t('signed.at', { date: formatInstant(locale, signature.signedAt) })}</p>
          <p>{signature.method === 'onsite' ? t('signed.onsite') : t('signed.remote')}</p>
        </div>
      ) : null}
      {report.status === 'refused' ? (
        <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50" data-testid="completion-refusal">
          <p className="font-medium">{t('refused.title')}</p>
          <p className="whitespace-pre-wrap break-words">{signature.refusalReason ?? '—'}</p>
        </div>
      ) : null}

      {report.garage ? <CompletionRestitution restitution={report.garage} locale={locale} idPrefix={`completion-view-garage-${report._id}`} testId="completion-view-garage" /> : null}

      {report.workSnapshot.length > 0 || !report.garage ? (
        <CompletionSection title={t('work.title')} id={`completion-view-work-${report._id}`}>
          <CompletionWorkTable lines={report.workSnapshot} locale={locale} idPrefix="completion-view" />
        </CompletionSection>
      ) : null}

      <CompletionSection title={t('amendments.title')} id={`completion-view-amendments-${report._id}`}>
        <CompletionAmendmentList lines={report.amendmentSnapshot} locale={locale} />
      </CompletionSection>

      <CompletionSection title={t('photos.title')} id={`completion-view-photos-${report._id}`}>
        {report.mediaIds.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('photos.noneSelected')}</p>
        ) : (
          <CompletionPhotoPicker groups={groups} selected={report.mediaIds} onChange={() => undefined} max={COMPLETION_MEDIA_MAX} locale={locale} idPrefix="completion-view-photo" readOnly />
        )}
      </CompletionSection>

      <CompletionSection title={t('reservations.title')} id={`completion-view-reservations-${report._id}`}>
        {report.reservations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('reservations.none')}</p>
        ) : (
          <ul className="divide-y rounded-md border text-sm" data-testid="completion-reservations">
            {report.reservations.map((reservation) => (
              <li key={reservation._id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2" data-testid={`completion-reservation-${reservation._id}`}>
                <div className="min-w-0 space-y-0.5">
                  <p className="break-words">{reservation.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      reservation.dueDate ? t('reservations.due', { date: formatCompletionDay(locale, reservation.dueDate) }) : null,
                      reservation.addedBy === 'customer' ? t('reservations.byCustomer') : null,
                      reservation.mediaIds.length ? t('reservations.photoCount', { count: reservation.mediaIds.length }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {reservation.resolvedAt ? (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
                      <CheckCircle2Icon className="size-3.5" aria-hidden />
                      {t('reservations.resolvedOn', { date: formatInstant(locale, reservation.resolvedAt) })}
                    </span>
                    {report.status === 'signed' && canResolve ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-11 md:min-h-8"
                        title={t('reservations.unresolveTitle')}
                        disabled={resolving !== null}
                        onClick={() => setPending({ id: reservation._id, description: reservation.description, undo: true })}
                        data-testid={`completion-reservation-unresolve-${reservation._id}`}
                      >
                        {resolving === reservation._id ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <Undo2Icon className="size-4" aria-hidden />}
                        {t('reservations.unresolve')}
                        <span className="sr-only">{`: ${reservation.description.slice(0, 80)}`}</span>
                      </Button>
                    ) : null}
                  </span>
                ) : report.status === 'signed' && canResolve ? (
                  <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-8" disabled={resolving !== null} onClick={() => setPending({ id: reservation._id, description: reservation.description, undo: false })} data-testid={`completion-reservation-resolve-${reservation._id}`}>
                    {resolving === reservation._id ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                    {t('reservations.resolve')}
                    <span className="sr-only">{`: ${reservation.description.slice(0, 80)}`}</span>
                  </Button>
                ) : report.status === 'signed' ? (
                  <span className="rounded-full border px-2 py-0.5 text-xs">{t('reservations.open')}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CompletionSection>

      <CompletionSection title={t('fields.customerComments')} id={`completion-view-comments-${report._id}`}>
        <p className="text-sm whitespace-pre-wrap break-words">{report.customerComments || '—'}</p>
      </CompletionSection>

      <AlertDialog open={pending !== null} onOpenChange={(open) => (open || resolving ? undefined : setPending(null))}>
        <AlertDialogContent data-testid="completion-reservation-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t(pending?.undo ? 'reservations.unresolveConfirmTitle' : 'reservations.resolveConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {pending
                ? t(pending.undo ? 'reservations.unresolveConfirmBody' : 'reservations.resolveConfirmBody', {
                    description: pending.description.slice(0, 160),
                    date: formatInstant(locale, new Date().toISOString()),
                  })
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resolving !== null}>{t('reservations.cancel')}</AlertDialogCancel>
            <Button type="button" onClick={() => void applyPending()} disabled={resolving !== null} data-testid="completion-reservation-confirm">
              {resolving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t(pending?.undo ? 'reservations.unresolveConfirm' : 'reservations.resolveConfirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
