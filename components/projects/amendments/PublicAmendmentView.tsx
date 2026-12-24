'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { CheckCircle2Icon, FileTextIcon, Loader2Icon, XCircleIcon } from 'lucide-react';

import { AmendmentQuantities } from '@/components/projects/amendments/AmendmentQuantities';
import { SignedCents, formatDateTime, formatDay } from '@/components/projects/amendments/amendment-shared';
import { useLocale } from '@/components/providers/locale-provider';
import SignatureCanvas from '@/components/sign/SignatureCanvas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiMessageText } from '@/hooks/business-query';
import { storedLineQuantities } from '@/lib/construction/ui-amendments';
import { amendmentText } from '@/lib/garage/additional-work';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { publicAcceptAmendmentSchema, publicRefuseAmendmentSchema } from '@/validators/amendment.schema';
import { companyLogoSrc } from '@/lib/storage/public-asset';

type Payload = {
  garage?: boolean;
  state: 'open' | 'accepted' | 'refused';
  company: { name: string; logoUrl: string | null; rows: string[] };
  project: { number: string | null; name: string | null };
  amendment: {
    number: string | null;
    title: string;
    description: string | null;
    status: string;
    validUntil: string | null;
    sentAt: string | null;
    lines: Array<{ action: 'add' | 'remove' | 'modify_quantity'; number: string | null; description: string; unit: string | null; quantityDelta: number; originalQuantity?: number | null; quantityBefore?: number | null; quantityAfter?: number | null; unitPriceExclTax: number; vatRate: number; totalExclTax: number; vatAmount: number; totalInclTax: number }>;
    totals: { netExclTax: number; vat: number; netInclTax: number };
    contractTotalsBefore: { exclTax: number | null; inclTax: number | null };
    contractTotalsAfter: { exclTax: number | null; inclTax: number | null };
    decision: { decision: 'accepted' | 'refused' | null; signerName: string | null; signedAt: string | null };
  };
  pdfUrl: string | null;
  /** The photos of the extra works (P2-14), short-lived links. */
  photoUrls?: string[];
};

type Unavailable = 'not_found' | 'expired' | 'cancelled' | 'already_decided' | 'unknown';
type View = { kind: 'ready'; data: Payload } | { kind: 'unavailable'; reason: Unavailable; companyName: string | null };

const api = (token: string) => `/api/public/amendment/${encodeURIComponent(token)}`;

/** Never throws: an HTTP failure becomes the "unavailable" view (404 / 409 / 410 like /sign/[token]). */
async function fetchPublicAmendment(url: string): Promise<View> {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    const payload = (await response.json().catch(() => ({}))) as Partial<Payload> & { error?: string; companyName?: string };
    if (!response.ok) return { kind: 'unavailable', reason: unavailableOf(response.status, payload.error), companyName: payload.companyName ?? null };
    return { kind: 'ready', data: payload as Payload };
  } catch {
    return { kind: 'unavailable', reason: 'unknown', companyName: null };
  }
}

function unavailableOf(status: number, error: unknown): Unavailable {
  if (status === 404 || error === 'not_found') return 'not_found';
  if (status === 409 || error === 'already_decided') return 'already_decided';
  if (error === 'cancelled') return 'cancelled';
  if (status === 410 || error === 'expired') return 'expired';
  return 'unknown';
}

/**
 * M07/F2: the customer's page of an amendment (/amendment/[token]), without session or CRM shell, branded
 * with the company of the token's record. Summary, lines and totals as stored by the server, PDF link, then Accept
 * (full name — the typed alternative to the drawing —, SignatureCanvas, "I accept" checkbox) or Refuse (reason).
 * States mirror /sign/[token]: not found (404), expired / cancelled (410), already answered (409). Never shows
 * internal notes, costs or user emails (the API does not send them).
 */
export function PublicAmendmentView({ token }: { token: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `amendments.publicUi.${key}`, vars);
  const { data: view, mutate } = useSWR<View>(token ? api(token) : null, fetchPublicAmendment, { revalidateOnFocus: false, shouldRetryOnError: false });
  const show = (next: View) => void mutate(next, { revalidate: false });

  return (
    <main className="min-h-dvh w-full overflow-x-hidden bg-slate-50 px-4 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:py-10" data-testid="public-amendment-page">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        {!view ? (
          <div className="space-y-3" role="status" aria-label={t('loading')}>
            <Skeleton className="h-24 w-full rounded-2xl" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        ) : view.kind === 'unavailable' ? (
          <UnavailableCard reason={view.reason} companyName={view.companyName} locale={locale} onRetry={() => void mutate()} />
        ) : (
          <Ready token={token} data={view.data} locale={locale} onDecided={(data) => show({ kind: 'ready', data })} onUnavailable={(reason, companyName) => show({ kind: 'unavailable', reason, companyName })} />
        )}
      </div>
    </main>
  );
}

function UnavailableCard({ reason, companyName, locale, onRetry }: { reason: Unavailable; companyName: string | null; locale: TranslationLocale; onRetry: () => void }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `amendments.publicUi.${key}`, vars);
  const company = companyName || t('thisCompany');
  const text = reason === 'not_found' ? t('notFound') : reason === 'expired' ? t('expired', { company }) : reason === 'cancelled' ? t('cancelled', { company }) : reason === 'already_decided' ? t('alreadyDecided') : t('unknownError');
  return (
    <section className="rounded-2xl border border-rose-200 bg-white p-5 shadow-sm" data-testid="public-amendment-unavailable" data-reason={reason}>
      <h1 className="text-xl font-semibold text-slate-950">{t('unavailableTitle')}</h1>
      <p className="mt-2 text-sm text-slate-700">{text}</p>
      {reason === 'unknown' ? (
        <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={onRetry}>
          {t('retry')}
        </Button>
      ) : null}
    </section>
  );
}

function Ready({ token, data, locale, onDecided, onUnavailable }: { token: string; data: Payload; locale: TranslationLocale; onDecided: (data: Payload) => void; onUnavailable: (reason: Unavailable, companyName: string | null) => void }) {
  // Garages: « Travaux supplémentaires » (garage.amendmentWording.publicUi.*, automotive requirements §8).
  const t = (key: string, vars?: Record<string, string | number>) => amendmentText(locale, `amendments.publicUi.${key}`, data.garage === true, vars);
  const amendment = data.amendment;
  const title = amendment.number ? t('title', { number: amendment.number }) : t('titleNoNumber');
  const actionLabel = { add: t('actionAdd'), remove: t('actionRemove'), modify_quantity: t('actionModify') } as const;

  return (
    <>
      <header className="rounded-2xl border bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          {data.company.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- company logo from the profile (public URL)
            <img src={companyLogoSrc(data.company.logoUrl) ?? undefined} alt={data.company.name} className="h-12 w-auto max-w-[8rem] object-contain" />
          ) : null}
          <div className="min-w-0">
            <p className="font-semibold text-slate-950">{data.company.name}</p>
            {data.company.rows.map((row) => (
              <p key={row} className="text-xs break-words text-slate-600">
                {row}
              </p>
            ))}
          </div>
        </div>
        <h1 className="mt-4 text-2xl font-semibold text-slate-950" data-testid="public-amendment-title">
          {title}
        </h1>
        <p className="mt-1 font-medium break-words text-slate-900">{amendment.title}</p>
        <p className="text-sm text-slate-600">
          {t('project')}: {[data.project.number, data.project.name].filter(Boolean).join(' · ')}
        </p>
        {amendment.validUntil && data.state === 'open' ? <p className="text-sm text-slate-600">{t('validUntil', { date: formatDay(locale, amendment.validUntil) })}</p> : null}
        {amendment.description ? <p className="mt-3 text-sm break-words whitespace-pre-line text-slate-800">{amendment.description}</p> : null}
        {data.pdfUrl ? (
          <Button asChild variant="outline" className="mt-3 min-h-11">
            <a href={data.pdfUrl} target="_blank" rel="noopener noreferrer" data-testid="public-amendment-pdf">
              <FileTextIcon className="size-4" aria-hidden />
              {t('openPdf')}
            </a>
          </Button>
        ) : null}
      </header>

      <section className="rounded-2xl border bg-white p-5 shadow-sm" aria-labelledby="public-amendment-lines">
        <h2 id="public-amendment-lines" className="text-lg font-semibold text-slate-950">
          {t('changes')}
        </h2>
        <ol className="mt-3 divide-y">
          {amendment.lines.map((line, index) => {
            const quantities = storedLineQuantities(line);
            return (
            <li key={index} className="py-3 text-sm" data-testid={`public-amendment-line-${index}`}>
              <p className="text-xs font-medium text-slate-600">{actionLabel[line.action]}</p>
              <p className="font-medium break-words text-slate-900">{[line.number, line.description].filter(Boolean).join(' ')}</p>
              {quantities ? <AmendmentQuantities quantities={quantities} unit={line.unit} locale={locale} labelClassName="text-slate-600" className="my-2 rounded-lg bg-slate-50 p-3 text-slate-900" testId={`public-amendment-quantities-${index}`} /> : null}
              <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-slate-700 sm:grid-cols-4">
                {quantities ? null : <div>
                  <dt className="text-xs text-slate-600">{t('quantity')}</dt>
                  <dd className="tabular-nums">
                    {line.action !== 'add' && line.quantityDelta > 0 ? '+' : ''}
                    {formatQuantityWithUnit(locale, line.quantityDelta, line.unit)}
                  </dd>
                </div>}
                <div>
                  <dt className="text-xs text-slate-600">{t('unitPrice')}</dt>
                  <dd>
                    <SignedCents cents={line.unitPriceExclTax} locale={locale} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-600">{t('vat')}</dt>
                  <dd className="tabular-nums">{line.vatRate} %</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-600">{t('total')}</dt>
                  <dd className="font-medium">
                    <SignedCents cents={line.totalExclTax} locale={locale} />
                  </dd>
                </div>
              </dl>
            </li>
            );
          })}
        </ol>
        {data.photoUrls?.length ? (
          <div className="mt-4" data-testid="public-amendment-photos">
            <h3 className="text-sm font-semibold text-slate-950">{t('photos')}</h3>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {data.photoUrls.map((url, index) => (
                <li key={url}>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- short presigned link of a private photo */}
                    <img src={url} alt={t('photoAlt', { index: index + 1 })} className="max-h-80 w-full rounded-lg border object-contain" />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <dl className="mt-4 grid gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-3" data-testid="public-amendment-totals">
          <div>
            <dt className="text-slate-600">
              {t('totals')} · {t('exclTax')}
            </dt>
            <dd className="font-semibold">
              <SignedCents cents={amendment.totals.netExclTax} locale={locale} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-600">{t('vatAmount')}</dt>
            <dd className="font-semibold">
              <SignedCents cents={amendment.totals.vat} locale={locale} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-600">
              {t('totals')} · {t('inclTax')}
            </dt>
            <dd className="font-semibold">
              <SignedCents cents={amendment.totals.netInclTax} locale={locale} />
            </dd>
          </div>
          {amendment.contractTotalsBefore.inclTax !== null ? (
            <div className="sm:col-span-3">
              <dt className="text-slate-600">{t('contractBefore')}</dt>
              <dd>
                <SignedCents cents={amendment.contractTotalsBefore.inclTax} locale={locale} />
              </dd>
            </div>
          ) : null}
          {amendment.contractTotalsAfter.inclTax !== null ? (
            <div className="sm:col-span-3">
              <dt className="text-slate-600">{t('contractAfter')}</dt>
              <dd className="font-semibold" data-testid="public-amendment-contract-after">
                <SignedCents cents={amendment.contractTotalsAfter.inclTax} locale={locale} />
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      {data.state === 'accepted' ? (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5" data-testid="public-amendment-accepted" role="status">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-emerald-950">
            <CheckCircle2Icon className="size-5" aria-hidden />
            {t('acceptedTitle')}
          </h2>
          <p className="mt-1 text-sm text-emerald-950">{t('acceptedBody', { company: data.company.name })}</p>
          {amendment.decision.signerName ? <p className="text-sm text-emerald-950">{t('acceptedBy', { name: amendment.decision.signerName, date: formatDateTime(locale, amendment.decision.signedAt) })}</p> : null}
        </section>
      ) : data.state === 'refused' ? (
        <section className="rounded-2xl border border-orange-200 bg-orange-50 p-5" data-testid="public-amendment-refused" role="status">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-orange-950">
            <XCircleIcon className="size-5" aria-hidden />
            {t('refusedTitle')}
          </h2>
          <p className="mt-1 text-sm text-orange-950">{t('refusedBody', { company: data.company.name })}</p>
        </section>
      ) : (
        <Decision token={token} locale={locale} garage={data.garage === true} onDecided={onDecided} onUnavailable={onUnavailable} />
      )}
    </>
  );
}

function Decision({
  token,
  locale,
  garage,
  onDecided,
  onUnavailable,
}: {
  token: string;
  locale: TranslationLocale;
  garage: boolean;
  onDecided: (data: Payload) => void;
  onUnavailable: (reason: Unavailable, companyName: string | null) => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => amendmentText(locale, `amendments.publicUi.${key}`, garage, vars);
  const [signerName, setSignerName] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'accept' | 'refuse' | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [refuseError, setRefuseError] = useState<string | null>(null);

  async function post(path: 'accept' | 'refuse', body: unknown, setError: (message: string) => void) {
    setBusy(path);
    try {
      const response = await fetch(`${api(token)}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const payload = (await response.json().catch(() => ({}))) as Partial<Payload> & { message?: string; error?: string; companyName?: string; errors?: Array<{ message: string }> };
      if (response.ok) {
        onDecided(payload as Payload);
        return;
      }
      if (response.status === 404 || response.status === 409 || response.status === 410) {
        onUnavailable(unavailableOf(response.status, payload.error), payload.companyName ?? null);
        return;
      }
      setError(apiMessageText(locale, payload.errors?.[0]?.message ?? payload.message));
    } catch {
      setError(t('unknownError'));
    } finally {
      setBusy(null);
    }
  }

  function accept() {
    setAcceptError(null);
    if (!accepted) return setAcceptError(t('acceptRequired'));
    if (!signature) return setAcceptError(t('signatureRequired'));
    const body = { signerName: signerName.trim(), signatureDataUrl: signature };
    const parsed = publicAcceptAmendmentSchema.safeParse(body);
    if (!parsed.success) return setAcceptError(apiMessageText(locale, parsed.error.issues[0]?.message));
    void post('accept', body, setAcceptError);
  }

  function refuse() {
    setRefuseError(null);
    const body = { reason: reason.trim() };
    const parsed = publicRefuseAmendmentSchema.safeParse(body);
    if (!parsed.success) return setRefuseError(apiMessageText(locale, parsed.error.issues[0]?.message));
    void post('refuse', body, setRefuseError);
  }

  return (
    <>
      <section className="rounded-2xl border bg-white p-5 shadow-sm" aria-labelledby="public-amendment-accept-title">
        <h2 id="public-amendment-accept-title" className="text-lg font-semibold text-slate-950">
          {t('acceptTitle')}
        </h2>
        <form
          className="mt-3 space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            accept();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="public-amendment-name">{t('signerName')}</Label>
            <Input id="public-amendment-name" className="min-h-11" autoComplete="name" maxLength={200} value={signerName} onChange={(event) => setSignerName(event.target.value)} data-testid="public-amendment-name" />
          </div>
          <div className="space-y-1.5" data-testid="public-amendment-signature">
            <p className="text-sm font-medium">{t('signature')}</p>
            {/* M07/T6: an accessible name and a typed-name alternative, so the amendment can be accepted without drawing. */}
            <SignatureCanvas
              onSignatureChange={setSignature}
              label={t('signatureBox')}
              typedFromName={{ value: signerName, label: t('typedSignature'), hint: t('typedSignatureHint'), testId: 'public-amendment-signature-typed' }}
              canvasTestId="public-amendment-signature-canvas"
              clearTestId="public-amendment-signature-clear"
            />
          </div>
          <div className="flex items-start gap-3">
            <input id="public-amendment-accept-checkbox" type="checkbox" className="mt-0.5 size-5 shrink-0 accent-emerald-700" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} data-testid="public-amendment-checkbox" />
            <Label htmlFor="public-amendment-accept-checkbox" className="text-sm leading-6">
              {t('iAccept')}
            </Label>
          </div>
          {acceptError ? (
            <p className="text-sm text-destructive" role="alert" data-testid="public-amendment-accept-error">
              {acceptError}
            </p>
          ) : null}
          <Button type="submit" className="min-h-12 w-full sm:w-auto" disabled={busy !== null} data-testid="public-amendment-accept">
            {busy === 'accept' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {busy === 'accept' ? t('accepting') : t('accept')}
          </Button>
        </form>
      </section>

      <section className="rounded-2xl border bg-white p-5 shadow-sm" aria-labelledby="public-amendment-refuse-title">
        <h2 id="public-amendment-refuse-title" className="text-lg font-semibold text-slate-950">
          {t('refuseTitle')}
        </h2>
        <form
          className="mt-3 space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            refuse();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="public-amendment-reason">{t('reason')}</Label>
            <Textarea id="public-amendment-reason" rows={3} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} data-testid="public-amendment-reason" />
          </div>
          {refuseError ? (
            <p className="text-sm text-destructive" role="alert" data-testid="public-amendment-refuse-error">
              {refuseError}
            </p>
          ) : null}
          <Button type="submit" variant="outline" className="min-h-12 w-full sm:w-auto" disabled={busy !== null} data-testid="public-amendment-refuse">
            {busy === 'refuse' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {busy === 'refuse' ? t('refusing') : t('refuse')}
          </Button>
        </form>
      </section>
    </>
  );
}
