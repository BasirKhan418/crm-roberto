'use client';

import { useState, type FormEvent } from 'react';

import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { ProjectSelect } from '@/components/projects/ProjectSelect';
import { QuotePaymentFields } from '@/components/quotes/QuoteTermsFields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useMatchingClient, useRefreshClientOptions } from '@/hooks/useMatchingClient';
import { useRecord } from '@/hooks/useRecordOptions';
import { apiMessageText } from '@/hooks/business-query';
import { matchingClient } from '@/lib/contacts/record-options';
import { translate } from '@/lib/i18n/messages';
import { termsErrors, termsFromQuote, termsPayload, type QuoteTermsPayload, type QuoteTermsState } from '@/lib/quotes/terms';
import { clientPayloadFromName } from '@/lib/tenders/document-info';

/** Luxembourg standard VAT rate, used when the company has no default (M04/F2). */
export const FALLBACK_VAT_RATE = 17;

/** Client report 17 Dec 2026 B3/B4: billToClientId carries the syndic the document names (empty = the client). */
export type ValidateValues = { clientId: string; billToClientId: string; date: string; defaultVatRate: number; title: string; projectId: string } & Pick<QuoteTermsPayload, 'paymentSchedule' | 'retentionPercent' | 'retentionMonths'> & {
  /** undefined = left as proposed (the server takes the document's, else the company's). */
  paymentTerms?: string | null;
  /** An accepted offer turned into a draft, to complete before it is accepted. */
  asDraft?: boolean;
};

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * M04/F2: "Validate and create quote" form (client preselected from the tender, date today, default VAT from the
 * company defaults or 17 %, optional project). The workspace saves pending edits, then POSTs /validate.
 * v3 I14: the subject and VAT rate come from the document when it gives them; when the document names a maître
 * d'ouvrage other than the chosen client, a warning offers to use the matching client or to create it.
 * Client report 17 Dec 2026 B3/B4: the owner (maître d'ouvrage) and the syndic are shown apart; the syndic is
 * proposed as "Facturer à" (matching client preselected, or created in one click).
 * Client report 28 Dec 2026: payment terms, schedule and retention are set here, before the quote exists; an accepted
 * offer (`accepted`) says that the quote will be accepted and locked, and can also give a draft.
 */
export function ValidateDialog({
  open,
  onOpenChange,
  initial,
  defaultVatRate,
  accepted = false,
  terms,
  canViewProjects,
  busy,
  errors,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: { clientId: string | null; projectId: string | null; title: string; documentClientName?: string | null; documentSyndicName?: string | null; /** Who sent the tender: proposed as « Facturer à » (client report 24 Dec 2026 P2-03). */ senderClientId?: string | null; senderName?: string | null; senderEmail?: string | null; senderPhone?: string | null };
  defaultVatRate: number;
  accepted?: boolean;
  /** Read in the document (else the company's payment terms). */
  terms?: { paymentTerms: string | null; paymentSchedule: Array<{ label?: string | null; percent: number }> };
  canViewProjects: boolean;
  busy: boolean;
  errors: Record<string, string>;
  onSubmit: (values: ValidateValues) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenders.review.ui.${key}`);
  const refreshClientOptions = useRefreshClientOptions();
  const [pickerRefresh, setPickerRefresh] = useState(0);
  const [creatingClient, setCreatingClient] = useState(false);
  const senderMatch = useMatchingClient({ id: initial.senderClientId, email: initial.senderEmail, name: initial.senderName });
  const sender = { name: initial.senderName?.trim() || initial.senderEmail?.trim() || null, match: senderMatch };
  const [clientChoice, setClientId] = useState<string | null>(initial.clientId);
  // Nobody named as client: the one who sent the tender is the client of the offer.
  const clientId = clientChoice ?? initial.senderClientId ?? sender.match?._id ?? '';
  // The syndic the document names is billed; else the sender of the tender.
  const documentSyndic = initial.documentSyndicName?.trim() || null;
  const syndicName = documentSyndic ?? sender.name;
  const namedSyndic = useMatchingClient({ name: documentSyndic });
  const syndicMatch = documentSyndic ? namedSyndic : sender.match;
  const [billToChoice, setBillToChoice] = useState<string | null>(null);
  // The syndic's client is proposed once the client list has loaded, until the user picks another one.
  const billToClientId = billToChoice ?? syndicMatch?._id ?? '';
  const [date, setDate] = useState(todayIso);
  const [vat, setVat] = useState(String(defaultVatRate));
  const [title, setTitle] = useState(initial.title);
  const [projectId, setProjectId] = useState(initial.projectId ?? '');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [paymentTerms, setPaymentTerms] = useState<string | null>(null);
  const [payment, setPayment] = useState<QuoteTermsState>(() => termsFromQuote({ paymentSchedule: terms?.paymentSchedule ?? [] }));
  const [paymentErrors, setPaymentErrors] = useState<Record<string, string>>({});
  const shown = { ...errors, ...localErrors };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create(false);
  }

  function create(asDraft: boolean) {
    const rate = Number(vat.replace(',', '.'));
    const next: Record<string, string> = {};
    if (!clientId) next.clientId = t('clientRequired');
    if (!Number.isFinite(rate) || rate < 0 || rate > 100 || vat.trim() === '') next.defaultVatRate = translate(locale, 'tenders.validation.vatInvalid');
    setLocalErrors(next);
    const wrongTerms = termsErrors(payment);
    setPaymentErrors(wrongTerms);
    if (Object.keys(next).length > 0 || Object.keys(wrongTerms).length > 0) return;
    const { paymentSchedule, retentionPercent, retentionMonths } = termsPayload(payment);
    onSubmit({
      clientId,
      billToClientId: billToClientId && billToClientId !== clientId ? billToClientId : '',
      date,
      defaultVatRate: rate,
      title: title.trim(),
      projectId,
      paymentTerms: paymentTerms === null ? undefined : paymentTerms.trim() || null,
      paymentSchedule,
      retentionPercent,
      retentionMonths,
      ...(accepted ? { asDraft } : {}),
    });
  }

  const documentName = initial.documentClientName?.trim() || null;
  const chosen = useRecord('client', clientId);
  const match = useMatchingClient({ name: documentName });
  // While the chosen client is being read there is nothing to compare yet.
  const mismatch = documentName !== null && !(clientId && !chosen) && !(chosen && matchingClient([chosen], { name: documentName }));

  async function createDocumentClient(name: string | null = documentName, select: (id: string) => void = setClientId, contact: { email?: string | null; phone?: string | null } = {}) {
    if (!name) return;
    setCreatingClient(true);
    try {
      const response = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...clientPayloadFromName(name), ...(contact.email ? { email: contact.email } : {}), ...(contact.phone ? { phone: contact.phone } : {}) }),
      });
      const body = (await response.json().catch(() => ({}))) as { data?: { _id?: string }; message?: string };
      if (!response.ok || !body.data?._id) {
        toast.error(body.message ? apiMessageText(locale, body.message) : translate(locale, 'tenderInfo.createFailed'));
        return;
      }
      select(body.data._id);
      setPickerRefresh((value) => value + 1);
      await refreshClientOptions();
      toast.success(translate(locale, 'tenderInfo.clientCreated', { name }));
    } catch {
      toast.error(translate(locale, 'tenderInfo.createFailed'));
    } finally {
      setCreatingClient(false);
    }
  }

  const error = (key: string) =>
    shown[key] ? (
      <p className="text-xs text-destructive" role="alert" id={`review-validate-${key}-error`}>
        {shown[key]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))} title={t('validateTitle')} description={t(accepted ? 'validateDescriptionAccepted' : 'validateDescription')} testId="review-validate-panel"
      // Client already known (tender import): focusing its picker would open the list over it and hide the name.
      initialFocusSelector={clientId ? '[data-testid="review-validate-submit"]' : undefined}
    >
      <form onSubmit={submit} className="space-y-4 pt-2" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="review-validate-client-input">{t('client')}</Label>
          <ClientPicker inputId="review-validate-client-input" value={clientId} onChange={setClientId} onClientSelected={() => undefined} inline refreshKey={pickerRefresh} />
          {error('clientId')}
          {mismatch && documentName ? (
            <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-sm dark:bg-amber-950/30" data-testid="review-validate-client-mismatch">
              <p className="flex items-start gap-2 text-amber-900 dark:text-amber-100">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {chosen ? translate(locale, 'tenderInfo.clientMismatch', { name: documentName }) : translate(locale, 'tenderInfo.clientNamed', { name: documentName })}
              </p>
              <div className="flex flex-wrap gap-2">
                {match ? (
                  <Button type="button" size="sm" variant="outline" className="h-auto max-w-full whitespace-normal py-1.5 text-left" onClick={() => setClientId(match._id)} data-testid="review-validate-use-client">
                    {translate(locale, 'tenderInfo.useExisting', { name: match.name })}
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" className="h-auto max-w-full whitespace-normal py-1.5 text-left" disabled={creatingClient} onClick={() => void createDocumentClient()} data-testid="review-validate-create-client">
                    {creatingClient ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                    {translate(locale, 'tenderInfo.createClient', { name: documentName })}
                  </Button>
                )}
              </div>
            </div>
          ) : null}
        </div>
        {syndicName ? (
          <div className="space-y-1.5" data-testid="review-validate-bill-to">
            <Label htmlFor="review-validate-bill-to-input">{t('billTo')}</Label>
            <p className="text-xs text-muted-foreground">{documentSyndic ? t('billToHint').replace('{name}', syndicName) : translate(locale, 'tenderResponse.respond.billToSender', { name: syndicName })}</p>
            <ClientPicker inputId="review-validate-bill-to-input" value={billToClientId} onChange={setBillToChoice} onClientSelected={() => undefined} inline refreshKey={pickerRefresh} />
            {!syndicMatch ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto max-w-full whitespace-normal py-1.5 text-left"
                disabled={creatingClient}
                onClick={() => void createDocumentClient(syndicName, setBillToChoice, documentSyndic ? {} : { email: initial.senderEmail, phone: initial.senderPhone })}
                data-testid="review-validate-create-syndic"
              >
                {creatingClient ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {translate(locale, 'tenderInfo.createClient', { name: syndicName })}
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-date">{t('date')}</Label>
            <Input id="review-validate-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} data-testid="review-validate-date" />
            {error('date')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-vat">{t('defaultVat')}</Label>
            <Input
              id="review-validate-vat"
              inputMode="decimal"
              value={vat}
              onChange={(event) => setVat(event.target.value)}
              aria-invalid={Boolean(shown.defaultVatRate)}
              data-testid="review-validate-vat"
            />
            {error('defaultVatRate')}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="review-validate-title">{t('quoteTitle')}</Label>
          <Input id="review-validate-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} data-testid="review-validate-title" />
          {error('title')}
        </div>
        {canViewProjects ? (
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-project">{t('project')}</Label>
            <ProjectSelect id="review-validate-project" value={projectId} onChange={(value) => setProjectId(value)} noneLabel={t('noProject')} testId="review-validate-project" />
            {error('projectId')}
          </div>
        ) : null}
        <section className="space-y-4 rounded-lg border p-3" aria-labelledby="review-validate-terms" data-testid="review-validate-terms">
          <div>
            <h3 id="review-validate-terms" className="text-sm font-semibold">
              {t('termsSection')}
            </h3>
            <p className="text-xs text-muted-foreground">{t('termsHint')}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-payment-terms">{t('paymentTerms')}</Label>
            <Textarea
              id="review-validate-payment-terms"
              rows={2}
              maxLength={500}
              placeholder={t('paymentTermsPlaceholder')}
              value={paymentTerms ?? terms?.paymentTerms ?? ''}
              onChange={(event) => setPaymentTerms(event.target.value)}
              data-testid="review-validate-payment-terms"
            />
            {error('paymentTerms')}
          </div>
          <QuotePaymentFields value={payment} onChange={setPayment} errors={paymentErrors} locale={locale} retention />
          {error('paymentSchedule')}
          {error('retentionPercent')}
          {error('retentionMonths')}
        </section>
        {error('general')}
        <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:justify-end">
          {accepted ? (
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => create(true)} data-testid="review-validate-draft">
              {t('validateSubmitDraft')}
            </Button>
          ) : null}
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy} data-testid="review-validate-submit">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t(accepted ? 'validateSubmitAccepted' : 'validateSubmit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
