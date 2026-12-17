'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { CheckCircle2Icon, FileDownIcon, Loader2Icon, PlusIcon, SmartphoneIcon, XIcon } from 'lucide-react';

import { CompletionAmendmentList, CompletionRestitution, CompletionSection, CompletionWorkTable, useCompletionT, formatCompletionDay } from '@/components/projects/completion/completion-shared';
import SignatureCanvas from '@/components/sign/SignatureCanvas';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { completionApi, type CompletionReport } from '@/hooks/useCompletionReports';
import { COMPLETION_TEXT_MAX } from '@/lib/construction/constants';
import type { TranslationLocale } from '@/lib/i18n/messages';
import { COMPLETION_CUSTOMER_RESERVATIONS_MAX, COMPLETION_RESERVATION_TEXT_MAX, COMPLETION_SIGNER_NAME_MAX, signOnsiteSchema } from '@/validators/completion-report.schema';

/** Drawing height: ~40 % of the viewport, 160–360 px (phones in landscape get a wide, usable pad). */
function signatureHeight(): number {
  if (typeof window === 'undefined') return 220;
  return Math.round(Math.min(360, Math.max(160, window.innerHeight * 0.4)));
}

/**
 * M07/F4: "Sign on site" full-screen mode for the supervisor's phone (POST …/sign-onsite; completion:edit + manager or
 * the project's field team, decided by the API). Report summary (scrollable region), customer name / email, quick
 * reservations, comments, the signature pad sized to the viewport (with a typed-name alternative), confirm → success
 * with the signed PDF link. While it is open and not signed, leaving the page asks for confirmation (beforeunload) and
 * Escape does not close it once something was entered.
 */
export function CompletionSignOnsite({
  open,
  onOpenChange,
  projectId,
  report,
  locale,
  defaultSignerName = null,
  defaultSignerEmail = null,
  onSigned,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  report: CompletionReport;
  locale: TranslationLocale;
  /** Client report 16 Dec 2026: the maître d'ouvrage's name, prefilled (still editable). */
  defaultSignerName?: string | null;
  /** Client report 17 Dec 2026 (R22): the client's e-mail, prefilled (still editable). */
  defaultSignerEmail?: string | null;
  onSigned: () => Promise<unknown> | void;
}) {
  const t = useCompletionT(locale);
  const prefilledName = (defaultSignerName ?? '').trim().slice(0, COMPLETION_SIGNER_NAME_MAX);
  const [signerName, setSignerName] = useState(prefilledName);
  const prefilledEmail = (defaultSignerEmail ?? '').trim();
  const [signerEmail, setSignerEmail] = useState(prefilledEmail);
  const [comments, setComments] = useState('');
  const [reservationDraft, setReservationDraft] = useState('');
  const [reservations, setReservations] = useState<string[]>([]);
  const [signature, setSignature] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signed, setSigned] = useState<CompletionReport | null>(null);
  const [padHeight, setPadHeight] = useState(signatureHeight);
  const successRef = useRef<HTMLHeadingElement | null>(null);

  const dirty = Boolean(signature || (signerName.trim() && signerName.trim() !== prefilledName) || (signerEmail.trim() && signerEmail.trim() !== prefilledEmail) || comments.trim() || reservations.length);
  const guard = open && !signed;

  useEffect(() => {
    if (!guard) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [guard]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => setPadHeight(signatureHeight());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [open]);

  useEffect(() => {
    if (signed) successRef.current?.focus();
  }, [signed]);

  function addReservation() {
    const value = reservationDraft.trim();
    if (!value || reservations.length >= COMPLETION_CUSTOMER_RESERVATIONS_MAX) return;
    setReservations([...reservations, value]);
    setReservationDraft('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const pending = reservationDraft.trim();
    const list = pending ? [...reservations, pending] : reservations;
    const check = signOnsiteSchema.safeParse({
      signerName,
      signerEmail,
      signatureDataUrl: signature ?? '',
      customerComments: comments,
      reservations: list.map((description) => ({ description })),
    });
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    if (!signature) {
      setErrors({ signatureDataUrl: t('onsite.signatureRequired') });
      return;
    }
    setSubmitting(true);
    const result = await completionApi.signOnsite(projectId, report._id, check.data);
    setSubmitting(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    setReservations(list);
    setReservationDraft('');
    setSigned(result.data.item);
    await onSigned();
  }

  const close = () => onOpenChange(false);
  const errorText = (field: string) =>
    errors[field] ? (
      <p id={`completion-onsite-${field}-error`} className="text-sm text-destructive">
        {errors[field]}
      </p>
    ) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-0 left-0 flex h-[100dvh] bg-background max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 pr-0 pb-0 sm:max-h-none sm:w-screen sm:max-w-none"
        onEscapeKeyDown={(event) => {
          if (guard && dirty) event.preventDefault();
        }}
        onInteractOutside={(event) => event.preventDefault()}
        data-testid="completion-onsite"
      >
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3 pt-[calc(0.75rem+var(--app-safe-area-top,0px))]">
          <div className="min-w-0">
            <DialogTitle className="truncate text-base">{t('onsite.title', { version: report.version })}</DialogTitle>
            <DialogDescription className="text-xs">{t('onsite.description')}</DialogDescription>
          </div>
          {signed ? null : (
            <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={close} data-testid="completion-onsite-cancel">
              <XIcon className="size-4" aria-hidden />
              {t('cancel')}
            </Button>
          )}
        </header>

        {signed ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-6 text-center" data-testid="completion-onsite-success">
            <CheckCircle2Icon className="size-12 text-emerald-700 dark:text-emerald-400" aria-hidden />
            <h2 ref={successRef} tabIndex={-1} className="text-xl font-semibold outline-none">
              {t('onsite.successTitle')}
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">{t('onsite.successBody', { name: signed.signature.signerName ?? '' })}</p>
            {signed.pdfUrl ? (
              <Button asChild className="min-h-12">
                <a href={signed.pdfUrl} target="_blank" rel="noopener noreferrer" data-testid="completion-signed-pdf">
                  <FileDownIcon className="size-4" aria-hidden />
                  {t('pdf.download')}
                </a>
              </Button>
            ) : (
              <p className="text-sm">{t('pdf.pending')}</p>
            )}
            <Button type="button" variant="outline" className="min-h-12" onClick={close} data-testid="completion-onsite-close">
              {t('close')}
            </Button>
          </div>
        ) : (
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} noValidate>
            <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
              <div className="max-h-[38dvh] space-y-4 overflow-y-auto rounded-md border p-3" tabIndex={0} role="region" aria-label={t('onsite.summaryRegion')} data-testid="completion-onsite-summary">
                <p className="text-sm">
                  <span className="text-muted-foreground">{t('fields.completionDate')}: </span>
                  <span className="font-medium">{formatCompletionDay(locale, report.completionDate)}</span>
                </p>
                {report.summary ? <p className="text-sm whitespace-pre-wrap break-words">{report.summary}</p> : null}
                {report.garage && report.workSnapshot.length === 0 ? null : (
                  <CompletionSection title={t('work.title')} id="completion-onsite-work">
                    <CompletionWorkTable lines={report.workSnapshot} locale={locale} idPrefix="completion-onsite" />
                  </CompletionSection>
                )}
                <CompletionSection title={t('amendments.title')} id="completion-onsite-amendments">
                  <CompletionAmendmentList lines={report.amendmentSnapshot} locale={locale} />
                </CompletionSection>
                {report.garage ? <CompletionRestitution restitution={report.garage} locale={locale} idPrefix="completion-onsite-restitution" testId="completion-onsite-restitution" /> : null}
                <p className="text-sm">{t('photos.count', { count: report.mediaIds.length })}</p>
                <CompletionSection title={t('reservations.title')} id="completion-onsite-existing-reservations">
                  {report.reservations.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('reservations.none')}</p>
                  ) : (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                      {report.reservations.map((reservation) => (
                        <li key={reservation._id} className="break-words">
                          {reservation.description}
                        </li>
                      ))}
                    </ul>
                  )}
                </CompletionSection>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="completion-onsite-name">{t('onsite.signerName')}</Label>
                  <Input
                    id="completion-onsite-name"
                    autoComplete="name"
                    className="min-h-11"
                    maxLength={COMPLETION_SIGNER_NAME_MAX}
                    value={signerName}
                    onChange={(event) => setSignerName(event.target.value)}
                    aria-invalid={errors.signerName ? true : undefined}
                    aria-describedby={errors.signerName ? 'completion-onsite-signerName-error' : undefined}
                    data-testid="completion-onsite-name"
                  />
                  {errorText('signerName')}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="completion-onsite-email">{t('onsite.signerEmail')}</Label>
                  <Input
                    id="completion-onsite-email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    className="min-h-11"
                    value={signerEmail}
                    onChange={(event) => setSignerEmail(event.target.value)}
                    aria-invalid={errors.signerEmail ? true : undefined}
                    aria-describedby={errors.signerEmail ? 'completion-onsite-signerEmail-error completion-onsite-email-hint' : 'completion-onsite-email-hint'}
                    data-testid="completion-onsite-email"
                  />
                  <p id="completion-onsite-email-hint" className="text-xs text-muted-foreground">
                    {t('onsite.signerEmailHint')}
                  </p>
                  {errorText('signerEmail')}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="completion-onsite-reservation">{t('onsite.addReservation')}</Label>
                <div className="flex gap-2">
                  <Input
                    id="completion-onsite-reservation"
                    className="min-h-11"
                    maxLength={COMPLETION_RESERVATION_TEXT_MAX}
                    value={reservationDraft}
                    onChange={(event) => setReservationDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addReservation();
                      }
                    }}
                    data-testid="completion-onsite-reservation"
                  />
                  <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={addReservation} data-testid="completion-onsite-reservation-add">
                    <PlusIcon className="size-4" aria-hidden />
                    {t('add')}
                  </Button>
                </div>
                {reservations.length ? (
                  <ul className="space-y-1" aria-label={t('onsite.newReservations')}>
                    {reservations.map((description, index) => (
                      <li key={`${index}-${description}`} className="flex items-start justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                        <span className="min-w-0 break-words">{description}</span>
                        <Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0" onClick={() => setReservations(reservations.filter((_, position) => position !== index))}>
                          {t('reservations.remove')}
                          <span className="sr-only">{` ${t('reservations.numbered', { number: index + 1 })}`}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {errorText('reservations')}
              </div>

              <div className="space-y-1">
                <Label htmlFor="completion-onsite-comments">{t('fields.customerComments')}</Label>
                <Textarea id="completion-onsite-comments" rows={2} maxLength={COMPLETION_TEXT_MAX} value={comments} onChange={(event) => setComments(event.target.value)} data-testid="completion-onsite-comments" />
                {errorText('customerComments')}
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-semibold">{t('onsite.signatureTitle')}</h3>
                <p className="hidden items-center gap-2 text-xs text-muted-foreground max-sm:portrait:flex" data-testid="completion-onsite-landscape-hint">
                  <SmartphoneIcon className="size-4 rotate-90" aria-hidden />
                  {t('onsite.landscapeHint')}
                </p>
                <SignatureCanvas
                  onSignatureChange={setSignature}
                  label={t('onsite.signatureLabel')}
                  height={padHeight}
                  typedName={{ inputId: 'completion-onsite-typed', label: t('signature.typedLabel'), hint: t('signature.typedHint'), testId: 'completion-signature-typed' }}
                  canvasTestId="completion-signature"
                  clearTestId="completion-signature-clear"
                />
                {errorText('signatureDataUrl')}
                <p className="text-xs text-muted-foreground">{t('onsite.legal')}</p>
              </div>
              {formError ? <ErrorMessage message={formError} /> : null}
            </div>
            <div className="border-t bg-background px-4 py-3 pb-[calc(0.75rem+var(--app-safe-area-bottom,0px))]">
              <Button type="submit" className="min-h-12 w-full" disabled={submitting || !signature || !signerName.trim()} data-testid="completion-sign-confirm">
                {submitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {t('onsite.confirm')}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
