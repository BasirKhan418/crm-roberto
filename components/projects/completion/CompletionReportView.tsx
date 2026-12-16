'use client';

import { useState } from 'react';

import { CheckCircle2Icon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { CompletionPhotoPicker, type PhotoGroups } from '@/components/projects/completion/CompletionPhotoPicker';
import { CompletionAmendmentList, CompletionSection, CompletionWorkTable, completionT, formatCompletionDay, formatInstant } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import { apiMessageText } from '@/hooks/business-query';
import { completionApi, type CompletionReport } from '@/hooks/useCompletionReports';
import { COMPLETION_MEDIA_MAX } from '@/lib/construction/constants';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';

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
  const t = completionT(locale);
  const [resolving, setResolving] = useState<string | null>(null);

  async function resolve(reservationId: string) {
    setResolving(reservationId);
    const result = await completionApi.resolveReservation(projectId, report._id, reservationId);
    setResolving(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('reservations.resolvedToast'));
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

      {report.garage ? (
        <CompletionSection title={translate(locale, 'garage.completion.section')} id={`completion-view-garage-${report._id}`}>
          <dl className="grid gap-3 text-sm sm:grid-cols-2" data-testid="completion-view-garage">
            <div>
              <dt className="text-xs text-muted-foreground">{translate(locale, 'garage.completion.finalMileage')}</dt>
              <dd className="font-medium">{report.garage.finalMileageKm != null ? `${report.garage.finalMileageKm.toLocaleString(locale === 'en' ? 'en-GB' : 'fr-FR')} km` : '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{translate(locale, 'garage.completion.testDrive')}</dt>
              <dd className="font-medium">
                {report.garage.testDrive == null ? '—' : translate(locale, report.garage.testDrive ? 'garage.completion.testDriveDone' : 'garage.completion.testDriveNotDone')}
                {report.garage.testDriveNotes ? <span className="block text-xs font-normal text-muted-foreground">{report.garage.testDriveNotes}</span> : null}
              </dd>
            </div>
            {report.garage.recommendations ? (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">{translate(locale, 'garage.completion.recommendations')}</dt>
                <dd className="whitespace-pre-wrap">{report.garage.recommendations}</dd>
              </div>
            ) : null}
          </dl>
        </CompletionSection>
      ) : null}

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
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
                    <CheckCircle2Icon className="size-3.5" aria-hidden />
                    {t('reservations.resolvedOn', { date: formatInstant(locale, reservation.resolvedAt) })}
                  </span>
                ) : report.status === 'signed' && canResolve ? (
                  <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-8" disabled={resolving !== null} onClick={() => void resolve(reservation._id)} data-testid={`completion-reservation-resolve-${reservation._id}`}>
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
    </div>
  );
}
