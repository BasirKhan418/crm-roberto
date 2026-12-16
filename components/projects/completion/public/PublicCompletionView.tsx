'use client';

import { useState, type FormEvent, type ReactNode } from 'react';

import { CheckCircle2Icon, FileTextIcon, Loader2Icon, PlusIcon, XCircleIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { CompletionAmendmentList, CompletionSection, CompletionGarageContext, CompletionRestitution, CompletionWorkTable, completionT, useCompletionT, formatCompletionDay, formatInstant } from '@/components/projects/completion/completion-shared';
import SignatureCanvas from '@/components/sign/SignatureCanvas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { publicCompletionUrl, usePublicCompletion, type PublicCompletion } from '@/hooks/useCompletionReports';
import { COMPLETION_TEXT_MAX } from '@/lib/construction/constants';
import type { TranslationLocale } from '@/lib/i18n/messages';
import {
  COMPLETION_CUSTOMER_RESERVATIONS_MAX,
  COMPLETION_REFUSAL_REASON_MAX,
  COMPLETION_RESERVATION_TEXT_MAX,
  COMPLETION_SIGNER_NAME_MAX,
  publicRefuseSchema,
  publicSignSchema,
} from '@/validators/completion-report.schema';

type Outcome = { kind: 'signed'; signedAt: string | null } | { kind: 'refused' } | null;

function Shell({ children, locale, onLocale, company }: { children: ReactNode; locale: TranslationLocale; onLocale: (locale: TranslationLocale) => void; company: string | null }) {
  const t = useCompletionT(locale);
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <header className="border-b bg-white dark:bg-slate-900">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <p className="min-w-0 truncate font-semibold" data-testid="public-completion-company">
            {company ?? 'ROBY HUB'}
          </p>
          <div className="flex gap-1" role="group" aria-label={t('public.language')}>
            {(['fr', 'en'] as const).map((value) => (
              <Button key={value} type="button" size="sm" variant={locale === value ? 'default' : 'outline'} className="min-h-11 min-w-11" aria-pressed={locale === value} onClick={() => onLocale(value)}>
                {value.toUpperCase()}
              </Button>
            ))}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">{children}</main>
    </div>
  );
}

function StatePanel({ tone, title, body, testState, action }: { tone: 'info' | 'success' | 'error'; title: string; body: string; testState: string; action?: ReactNode }) {
  const toneClass =
    tone === 'success'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-50'
      : tone === 'error'
        ? 'border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50'
        : 'border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50';
  return (
    <section className={`space-y-3 rounded-xl border p-6 ${toneClass}`} data-testid="public-completion-state" data-state={testState}>
      <div className="flex items-start gap-3">
        {tone === 'success' ? <CheckCircle2Icon className="mt-0.5 size-6 shrink-0" aria-hidden /> : tone === 'error' ? <XCircleIcon className="mt-0.5 size-6 shrink-0" aria-hidden /> : null}
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="text-sm">{body}</p>
        </div>
      </div>
      {action}
    </section>
  );
}

/** The report, the customer's additions and the sign / refuse actions (link usable). */
function ReadyView({ token, item, locale, onOutcome, onGone }: { token: string; item: PublicCompletion; locale: TranslationLocale; onOutcome: (outcome: Outcome) => void; onGone: () => void }) {
  const t = useCompletionT(locale);
  const [reservationDraft, setReservationDraft] = useState('');
  const [reservations, setReservations] = useState<string[]>([]);
  const [comments, setComments] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<'sign' | 'refuse' | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');

  const project = [item.project.number, item.project.name].filter(Boolean).join(' · ');

  /** 409 / 410 / 404 mean the link is no longer usable: reload its state. 429: a toast. */
  function handleFailure(result: { status: number; message: string; errors?: Array<{ field: string; message: string }> }) {
    if (result.status === 404 || result.status === 409 || result.status === 410) {
      onGone();
      return;
    }
    if (result.status === 429) {
      toast.error(t('public.rateLimited'));
      return;
    }
    const fields = apiFieldErrors(locale, result.errors);
    if (Object.keys(fields).length) setErrors(fields);
    else toast.error(apiMessageText(locale, result.message));
  }

  function addReservation() {
    const value = reservationDraft.trim();
    if (!value || reservations.length >= COMPLETION_CUSTOMER_RESERVATIONS_MAX) return;
    setReservations([...reservations, value]);
    setReservationDraft('');
  }

  async function sign(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    const pending = reservationDraft.trim();
    const list = pending ? [...reservations, pending] : reservations;
    const check = publicSignSchema.safeParse({ signerName, signatureDataUrl: signature ?? '', customerComments: comments, reservations: list.map((description) => ({ description })) });
    if (!check.success || !signature) {
      const next: Record<string, string> = {};
      for (const issue of check.success ? [] : check.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      if (!signature) next.signatureDataUrl = t('onsite.signatureRequired');
      setErrors(next);
      return;
    }
    setSubmitting('sign');
    const result = await sendBusinessRequest<{ item: { status: 'signed'; signedAt: string | null } }>(publicCompletionUrl(token, '/sign'), 'POST', check.data);
    setSubmitting(null);
    if (!result.ok) return handleFailure(result);
    onOutcome({ kind: 'signed', signedAt: result.data.item.signedAt });
  }

  async function refuse() {
    setErrors({});
    const check = publicRefuseSchema.safeParse({ reason });
    if (!check.success) {
      setErrors({ reason: apiMessageText(locale, check.error.issues[0]?.message) });
      return;
    }
    setSubmitting('refuse');
    const result = await sendBusinessRequest(publicCompletionUrl(token, '/refuse'), 'POST', check.data);
    setSubmitting(null);
    if (!result.ok) return handleFailure(result);
    onOutcome({ kind: 'refused' });
  }

  const errorText = (field: string) =>
    errors[field] ? (
      <p id={`public-completion-${field}-error`} className="text-sm text-red-700 dark:text-red-300">
        {errors[field]}
      </p>
    ) : null;

  return (
    <>
      <section className="space-y-3 rounded-xl border bg-white p-4 sm:p-6 dark:bg-slate-900" aria-labelledby="public-completion-title" data-testid="public-completion-state" data-state="ready">
        <h1 id="public-completion-title" className="text-2xl font-semibold">
          {t('public.title')}
        </h1>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-600 dark:text-slate-300">{t('public.project')}</dt>
            <dd className="font-medium break-words">{[project, item.project.city].filter(Boolean).join(' – ') || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-600 dark:text-slate-300">{t('public.client')}</dt>
            <dd className="font-medium break-words">{item.client.name || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-600 dark:text-slate-300">{t('fields.completionDate')}</dt>
            <dd className="font-medium">{formatCompletionDay(locale, item.completionDate)}</dd>
          </div>
          <div>
            <dt className="text-slate-600 dark:text-slate-300">{t('public.version')}</dt>
            <dd className="font-medium">{item.version}</dd>
          </div>
        </dl>
        <p className="text-xs text-slate-600 dark:text-slate-300">{t('public.expires', { date: formatInstant(locale, item.expiresAt) })}</p>
        <Button asChild variant="outline" className="min-h-11">
          <a href={item.previewPdfUrl} target="_blank" rel="noopener noreferrer" data-testid="public-completion-preview">
            <FileTextIcon className="size-4" aria-hidden />
            {t('public.preview')}
          </a>
        </Button>
      </section>

      <section className="space-y-5 rounded-xl border bg-white p-4 sm:p-6 dark:bg-slate-900" aria-label={t('public.reportContent')}>
        {item.summary ? (
          <CompletionSection title={t('fields.summary')} id="public-completion-summary">
            <p className="text-sm whitespace-pre-wrap break-words">{item.summary}</p>
          </CompletionSection>
        ) : null}
        {item.garage && item.workSnapshot.length === 0 ? null : (
          <CompletionSection title={t('work.title')} id="public-completion-work">
            <CompletionWorkTable lines={item.workSnapshot} locale={locale} idPrefix="public-completion" />
          </CompletionSection>
        )}
        <CompletionSection title={t('amendments.title')} id="public-completion-amendments">
          <CompletionAmendmentList lines={item.amendments} locale={locale} />
        </CompletionSection>
        {item.restitution ? <CompletionRestitution restitution={item.restitution} locale={locale} idPrefix="public-completion-restitution" testId="public-completion-restitution" /> : null}
        <p className="text-sm">{t('public.photoCount', { count: item.photoCount })}</p>
        <CompletionSection title={t('reservations.title')} id="public-completion-reservations">
          {item.reservations.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-300">{t('reservations.none')}</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {item.reservations.map((reservation, index) => (
                <li key={`${index}-${reservation.description}`} className="break-words">
                  {reservation.description}
                  {reservation.dueDate ? <span className="text-slate-600 dark:text-slate-300">{` (${t('reservations.due', { date: formatCompletionDay(locale, reservation.dueDate) })})`}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </CompletionSection>
        {item.customerComments ? (
          <CompletionSection title={t('fields.customerComments')} id="public-completion-existing-comments">
            <p className="text-sm whitespace-pre-wrap break-words">{item.customerComments}</p>
          </CompletionSection>
        ) : null}
      </section>

      <form className="space-y-5 rounded-xl border bg-white p-4 sm:p-6 dark:bg-slate-900" onSubmit={sign} noValidate aria-labelledby="public-completion-sign-title">
        <h2 id="public-completion-sign-title" className="text-lg font-semibold">
          {t('public.signTitle')}
        </h2>
        <div className="space-y-2">
          <Label htmlFor="public-completion-reservation">{t('public.addReservation')}</Label>
          <div className="flex gap-2">
            <Input
              id="public-completion-reservation"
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
              data-testid="public-completion-reservation"
            />
            <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={addReservation} data-testid="public-completion-reservation-add">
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
          <Label htmlFor="public-completion-comments">{t('fields.customerComments')}</Label>
          <Textarea id="public-completion-comments" rows={3} maxLength={COMPLETION_TEXT_MAX} value={comments} onChange={(event) => setComments(event.target.value)} data-testid="public-completion-comments" />
          {errorText('customerComments')}
        </div>
        <div className="space-y-1">
          <Label htmlFor="public-completion-name">{t('public.signerName')}</Label>
          <Input
            id="public-completion-name"
            autoComplete="name"
            className="min-h-11"
            maxLength={COMPLETION_SIGNER_NAME_MAX}
            value={signerName}
            onChange={(event) => setSignerName(event.target.value)}
            aria-invalid={errors.signerName ? true : undefined}
            aria-describedby={errors.signerName ? 'public-completion-signerName-error' : undefined}
            data-testid="public-completion-name"
          />
          {errorText('signerName')}
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('onsite.signatureTitle')}</h3>
          <SignatureCanvas
            onSignatureChange={setSignature}
            label={t('onsite.signatureLabel')}
            typedName={{ inputId: 'public-completion-typed', label: t('signature.typedLabel'), hint: t('signature.typedHint'), testId: 'public-completion-signature-typed' }}
            canvasTestId="public-completion-signature"
            clearTestId="public-completion-signature-clear"
          />
          {errorText('signatureDataUrl')}
          <p className="text-xs text-slate-600 dark:text-slate-300">{t('public.legal')}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
          <Button type="button" variant="outline" className="min-h-12" aria-expanded={refusing} onClick={() => setRefusing((value) => !value)} data-testid="public-completion-refuse">
            {t('public.refuse')}
          </Button>
          <Button type="submit" className="min-h-12" disabled={submitting !== null} data-testid="public-completion-sign">
            {submitting === 'sign' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('public.sign')}
          </Button>
        </div>
        {refusing ? (
          <div className="space-y-2 rounded-md border border-red-300 p-3 dark:border-red-800" data-testid="public-completion-refuse-panel">
            <Label htmlFor="public-completion-reason">{t('public.refuseReason')}</Label>
            <Textarea
              id="public-completion-reason"
              rows={3}
              maxLength={COMPLETION_REFUSAL_REASON_MAX}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? 'public-completion-reason-error' : undefined}
              data-testid="public-completion-reason"
            />
            {errorText('reason')}
            <Button type="button" variant="destructive" className="min-h-11" disabled={submitting !== null} onClick={() => void refuse()} data-testid="public-completion-refuse-confirm">
              {submitting === 'refuse' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('public.refuseConfirm')}
            </Button>
          </div>
        ) : null}
      </form>
    </>
  );
}

/**
 * M07/F4: public page of a completion report sent for remote signature (/completion/[token], no session, no CRM shell).
 * States mirror app/sign/[token]: unknown link, expired, replaced / withdrawn, already signed, refused; the customer
 * reads the report (+ the preview PDF), may add reservations and comments, then signs (drawn or typed name) or refuses.
 */
export function PublicCompletionView({ token }: { token: string }) {
  const { locale, setLocale } = useLocale();
  const { state, mutate } = usePublicCompletion(token);
  // Garage wording (§14) from the payload; kept once known so the thank-you panels after signing keep it too.
  const [garage, setGarage] = useState(false);
  if (!garage && state?.kind === 'ready' && state.item.garage === true) setGarage(true);
  const t = completionT(locale, garage);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const company = state?.kind === 'ready' ? state.item.company.name : null;

  let content: ReactNode;
  if (outcome?.kind === 'signed') {
    content = <StatePanel tone="success" testState="done-signed" title={t('public.doneSignedTitle')} body={t('public.doneSignedBody', { date: formatInstant(locale, outcome.signedAt) })} />;
  } else if (outcome?.kind === 'refused') {
    content = <StatePanel tone="info" testState="done-refused" title={t('public.doneRefusedTitle')} body={t('public.doneRefusedBody')} />;
  } else if (!state) {
    content = (
      <div className="flex items-center gap-2 text-sm" role="status" data-testid="public-completion-loading">
        <Loader2Icon className="size-4 animate-spin" aria-hidden />
        {t('loading')}
      </div>
    );
  } else if (state.kind === 'ready') {
    content = <ReadyView token={token} item={state.item} locale={locale} onOutcome={setOutcome} onGone={() => void mutate()} />;
  } else if (state.kind === 'decided') {
    content =
      state.state === 'refused' ? (
        <StatePanel tone="info" testState="refused" title={t('public.refusedTitle')} body={t('public.refusedBody')} />
      ) : (
        <StatePanel tone="success" testState="signed" title={t('public.signedTitle')} body={t('public.signedBody')} />
      );
  } else if (state.kind === 'expired') {
    content = <StatePanel tone="error" testState="expired" title={t('public.unavailableTitle')} body={t('public.expiredBody')} />;
  } else if (state.kind === 'closed') {
    content = <StatePanel tone="error" testState="cancelled" title={t('public.unavailableTitle')} body={t('public.closedBody')} />;
  } else if (state.kind === 'notFound') {
    content = <StatePanel tone="error" testState="unknown" title={t('public.unavailableTitle')} body={t('public.notFoundBody')} />;
  } else {
    content = (
      <StatePanel
        tone="error"
        testState={state.kind === 'rateLimited' ? 'rate-limited' : 'error'}
        title={t('public.unavailableTitle')}
        body={state.kind === 'rateLimited' ? t('public.rateLimited') : t('public.errorBody')}
        action={
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void mutate()} data-testid="public-completion-retry">
            {t('retry')}
          </Button>
        }
      />
    );
  }

  return (
    <CompletionGarageContext.Provider value={garage}>
      <Shell locale={locale} onLocale={setLocale} company={company}>
        {content}
      </Shell>
    </CompletionGarageContext.Provider>
  );
}

