'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { AlertTriangleIcon, Loader2Icon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { EmailChipsInput } from '@/components/invoices/EmailChipsInput';
import { BillingDialog } from '@/components/projects/billing/BillingDialog';
import { BillingPreviewView } from '@/components/projects/billing/BillingPreviewView';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { useDefaultNotes } from '@/hooks/useCompanyDefaults';
import { issueBilling, previewBilling, type BillingDraft, type IssueBody } from '@/hooks/useProjectBilling';
import { WIZARD_KINDS, alreadyInvoicedScheduleStep, formatCents, preselectedScheduleStep, scheduleStepChoices, wizardRequest, type UiLocale, type WizardKind } from '@/lib/construction/billing-ui';
import type { ScheduleEntryView } from '@/hooks/useProjectBilling';
import { businessToday } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { billingIssueSchema } from '@/validators/project-billing.schema';

const STEPS = ['kind', 'params', 'preview', 'issue'] as const;
type Step = 1 | 2 | 3 | 4;

export type WizardPrefill = { kind: WizardKind; valueText: string; scheduleEntryId?: string };

/**
 * M07/F3: "New invoice" wizard — 1 kind → 2 parameters → 3 PREVIEW (POST …/billing/preview, never computed here) →
 * 4 dates, subject, recipients (chips, default the client's email), "Issue only" / "Issue and send" after the explicit
 * immutability warning. Every step is a form (Enter = next), so the wizard can be completed with the keyboard. The
 * issue route recomputes everything; a schedule entry ("Review & issue") is passed as scheduleEntryId.
 */
export function NewInvoiceWizard({
  projectId,
  locale,
  defaultRecipient,
  clientHasAddress = null,
  billedClientId = null,
  prefill,
  scheduleEntries = [],
  onOpenChange,
  onIssued,
}: {
  projectId: string;
  locale: UiLocale;
  defaultRecipient: string | null;
  /** Client report I8: false = the billed client has no postal address (warn before issuing). */
  clientHasAddress?: boolean | null;
  billedClientId?: string | null;
  prefill?: WizardPrefill | null;
  /** Client report 17 Dec 2026 (B5): the project's schedule, to link the invoice to the step it settles. */
  scheduleEntries?: ScheduleEntryView[];
  onOpenChange: (open: boolean) => void;
  onIssued: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.${key}`, vars);
  const today = businessToday();
  const [step, setStep] = useState<Step>(prefill ? 3 : 1);
  const [kind, setKind] = useState<WizardKind | null>(prefill?.kind ?? null);
  const [valueText, setValueText] = useState(prefill?.valueText ?? '');
  const [vatText, setVatText] = useState('');
  const [draft, setDraft] = useState<BillingDraft | null>(null);
  const [previewing, setPreviewing] = useState(Boolean(prefill));
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [date, setDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [subject, setSubject] = useState('');
  // Client report 27 Dec 2026: the company's default notes of an invoice, editable until it is issued.
  const defaultNotes = useDefaultNotes('invoice', true);
  const [typedNotes, setTypedNotes] = useState<string | null>(null);
  const notes = typedNotes ?? defaultNotes ?? '';
  const [recipients, setRecipients] = useState<string[]>(defaultRecipient ? [defaultRecipient] : []);
  const [cc, setCc] = useState<string[]>([]);
  const [issuing, setIssuing] = useState<'issue' | 'send' | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // Client report 17 Dec 2026 (B5): the step this invoice settles — chosen on the last step (preselected), or the
  // entry « Vérifier et émettre » opened the wizard for. "" = the server's own match.
  const [chosenStepId, setChosenStepId] = useState<string | null>(null);
  // Client report 18 Dec 2026 (B5): every step of the schedule, whatever the kind of the invoice.
  const stepChoices = scheduleStepChoices(scheduleEntries, kind);
  const preselectedStepId = preselectedScheduleStep(
    scheduleEntries,
    kind,
    kind ? wizardRequest(kind, valueText, vatText) : null,
    draft ? { amountExclTax: draft.totals.totalExcludingTax, contractTotal: draft.after.CT } : null
  );
  const scheduleEntryId = prefill?.scheduleEntryId ?? ((chosenStepId ?? preselectedStepId) || undefined);
  const chosenStep = stepChoices.find((entry) => entry._id === scheduleEntryId) ?? null;
  const invoicedTwice = scheduleEntryId
    ? null
    : alreadyInvoicedScheduleStep(scheduleEntries, kind, draft ? { amountExclTax: draft.totals.totalExcludingTax, contractTotal: draft.after.CT } : null);

  const isAdvance = kind === 'advance_percent' || kind === 'advance_fixed';
  // Client report 17 Dec 2026 (R10): « Suivant » stays disabled on an error or when the preview has nothing to invoice.
  const nothingToInvoice = Boolean(draft && draft.totals.totalIncludingTax <= 0 && draft.invoiceKind !== 'final');

  async function runPreview(nextKind: WizardKind | null, nextValue: string, nextVat: string): Promise<void> {
    setFormError(null);
    setFieldErrors({});
    if (!nextKind) return;
    const request = wizardRequest(nextKind, nextValue, nextVat);
    if (!request) {
      const errors: Record<string, string> = {};
      if (wizardRequest(nextKind, nextValue, '') === null) errors.value = t(nextKind === 'advance_percent' ? 'wizard.invalidPercent' : 'wizard.invalidAmount');
      else errors.vatRate = t('wizard.invalidVat');
      setFieldErrors(errors);
      setStep(2);
      setPreviewing(false);
      return;
    }
    setPreviewing(true);
    const result = await previewBilling(projectId, request);
    setPreviewing(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setFieldErrors(fields);
      setFormError(Object.keys(fields).length === 0 ? apiMessageText(locale, result.message) : null);
      setStep(2);
      return;
    }
    setDraft(result.data.item);
    setStep(3);
  }

  // A prefilled wizard ("Review & issue") opens on the preview: compute it on mount (state is set in the callback).
  const prefillKind = prefill?.kind ?? null;
  const prefillValue = prefill?.valueText ?? '';
  useEffect(() => {
    if (!prefillKind) return;
    let cancelled = false;
    const request = wizardRequest(prefillKind, prefillValue, '');
    void (request ? previewBilling(projectId, request) : Promise.resolve(null)).then((result) => {
      if (cancelled) return;
      setPreviewing(false);
      if (result && result.ok) {
        setDraft(result.data.item);
        return;
      }
      setFormError(apiMessageText(locale, result && !result.ok ? result.message : null));
      setStep(2);
    });
    return () => {
      cancelled = true;
    };
  }, [locale, prefillKind, prefillValue, projectId]);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  function submitKind(event: FormEvent) {
    event.preventDefault();
    if (!kind) {
      setFieldErrors({ kind: translate(locale, 'billing.validation.invalidKind') });
      return;
    }
    setFieldErrors({});
    setFormError(null);
    // Client report 16 Dec 2026: a situation / final / single invoice has no parameter — skip the empty step and
    // go straight to the preview (the parameters step only reappears to show an error).
    if (kind !== 'advance_percent' && kind !== 'advance_fixed') {
      setDraft(null);
      setStep(3);
      void runPreview(kind, '', '');
      return;
    }
    setStep(2);
  }

  function submitParams(event: FormEvent) {
    event.preventDefault();
    void runPreview(kind, valueText, vatText);
  }

  async function issue(send: boolean) {
    if (!kind || !draft) return;
    const request = wizardRequest(kind, valueText, vatText);
    if (!request) return;
    const body: IssueBody = {
      ...request,
      date,
      ...(dueDate ? { dueDate } : {}),
      ...(subject.trim() ? { subject: subject.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(scheduleEntryId ? { scheduleEntryId } : {}),
      ...(send ? { send: true, ...(recipients.length > 0 ? { recipients } : {}), ...(cc.length > 0 ? { cc } : {}) } : {}),
    };
    const check = billingIssueSchema.safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issueItem of check.error.issues) {
        const field = String(issueItem.path[0] ?? 'form');
        if (!next[field]) next[field] = apiMessageText(locale, issueItem.message);
      }
      setFieldErrors(next);
      return;
    }
    setFieldErrors({});
    setFormError(null);
    setIssuing(send ? 'send' : 'issue');
    const result = await issueBilling(projectId, body);
    setIssuing(null);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setFieldErrors(fields);
      setFormError(Object.keys(fields).length === 0 ? apiMessageText(locale, result.message) : null);
      return;
    }
    const number = result.data.item.invoiceNumber;
    const sent = result.data.send;
    if (!send || !sent) toast.success(t('issue.issued', { number }));
    else if (sent.ok) toast.success(t(sent.delivery === 'queued' ? 'issue.issuedAndQueued' : 'issue.issuedAndSent', { number }));
    else toast.warning(t('issue.sendFailed', { number }));
    onIssued();
    onOpenChange(false);
  }

  const stepName = t(`wizard.steps.${STEPS[step - 1]}`);
  const errorText = (field: string) =>
    fieldErrors[field] ? (
      <p id={`billing-wizard-${field}-error`} className="text-xs text-red-700 dark:text-red-300">
        {fieldErrors[field]}
      </p>
    ) : null;
  const formAlert = formError ? (
    <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300" role="alert" data-testid="billing-wizard-error">
      {formError}
    </p>
  ) : null;
  const footer = (children: ReactNode) => <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end">{children}</div>;
  const cancelButton = (
    <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} disabled={issuing !== null} data-testid="billing-wizard-cancel">
      {t('wizard.cancel')}
    </Button>
  );
  const backButton = (to: Step) => (
    <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setStep(to)} disabled={issuing !== null || previewing} data-testid="billing-wizard-back">
      {t('wizard.back')}
    </Button>
  );

  return (
    <BillingDialog open onOpenChange={(open) => (issuing ? undefined : onOpenChange(open))} title={prefill?.scheduleEntryId ? t('wizard.reviewTitle') : t('wizard.title')} description={t('wizard.description')} testId="billing-wizard">
      <div className="space-y-4">
        <ol className="grid grid-cols-4 gap-1" aria-label={t('wizard.title')}>
          {STEPS.map((name, index) => (
            <li
              key={name}
              aria-current={index + 1 === step ? 'step' : undefined}
              className={cn('rounded-md border px-1.5 py-1 text-center text-xs', index + 1 === step ? 'border-primary bg-primary text-primary-foreground' : index + 1 < step ? 'border-primary/40 text-foreground' : 'text-muted-foreground')}
            >
              {t(`wizard.steps.${name}`)}
            </li>
          ))}
        </ol>
        <h3 ref={headingRef} tabIndex={-1} className="text-sm font-semibold outline-none" data-testid="billing-wizard-step" data-step={step}>
          {t('wizard.stepOf', { step, name: stepName })}
        </h3>

        {step === 1 ? (
          <form className="space-y-3" onSubmit={submitKind} noValidate>
            <fieldset className="space-y-2" aria-describedby={fieldErrors.kind ? 'billing-wizard-kind-error' : undefined}>
              <legend className="mb-2 text-sm font-medium">{t('wizard.kindLegend')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {WIZARD_KINDS.map((option) => (
                  <label
                    key={option}
                    className={cn('flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring')}
                  >
                    <input
                      type="radio"
                      name="billing-kind"
                      value={option}
                      checked={kind === option}
                      onChange={() => {
                        setKind(option);
                        setValueText('');
                        setDraft(null);
                        setFieldErrors({});
                      }}
                      className="mt-0.5 size-4 accent-primary"
                      data-testid={`billing-kind-${option}`}
                    />
                    <span className="space-y-0.5">
                      <span className="block font-medium">{t(`wizard.kinds.${option}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`wizard.kindHints.${option}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {errorText('kind')}
            {footer(
              <>
                {cancelButton}
                <Button type="submit" className="min-h-11 sm:min-h-9" data-testid="billing-wizard-next">
                  {t('wizard.next')}
                </Button>
              </>
            )}
          </form>
        ) : null}

        {step === 2 ? (
          <form className="space-y-3" onSubmit={submitParams} noValidate>
            {isAdvance ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="billing-wizard-value">{t(kind === 'advance_percent' ? 'wizard.percentLabel' : 'wizard.amountLabel')}</Label>
                  <Input
                    id="billing-wizard-value"
                    inputMode="decimal"
                    autoComplete="off"
                    value={valueText}
                    onChange={(event) => setValueText(event.target.value)}
                    aria-invalid={Boolean(fieldErrors.value)}
                    aria-describedby={fieldErrors.value ? 'billing-wizard-value-error' : 'billing-wizard-value-hint'}
                    data-testid="billing-wizard-value"
                  />
                  {fieldErrors.value ? errorText('value') : <p id="billing-wizard-value-hint" className="text-xs text-muted-foreground">{t('wizard.decimalHint')}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="billing-wizard-vat">{t('wizard.vatLabel')}</Label>
                  <Input
                    id="billing-wizard-vat"
                    inputMode="decimal"
                    autoComplete="off"
                    className="max-w-32"
                    value={vatText}
                    onChange={(event) => setVatText(event.target.value)}
                    aria-invalid={Boolean(fieldErrors.vatRate)}
                    aria-describedby={fieldErrors.vatRate ? 'billing-wizard-vatRate-error' : 'billing-wizard-vat-hint'}
                    data-testid="billing-wizard-vat"
                  />
                  {fieldErrors.vatRate ? errorText('vatRate') : <p id="billing-wizard-vat-hint" className="text-xs text-muted-foreground">{t('wizard.vatHint')}</p>}
                </div>
              </>
            ) : (
              <p className="rounded-lg border bg-muted/30 p-3 text-sm">{t('wizard.noParams')}</p>
            )}
            {formAlert}
            {footer(
              <>
                {cancelButton}
                {backButton(1)}
                <Button type="submit" className="min-h-11 sm:min-h-9" disabled={previewing} data-testid="billing-wizard-next">
                  {previewing ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {t('wizard.next')}
                </Button>
              </>
            )}
          </form>
        ) : null}

        {step === 3 ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft && !nothingToInvoice && !formError) setStep(4);
            }}
            noValidate
          >
            {previewing || !draft ? (
              <div className="space-y-2" role="status" aria-label={t('wizard.previewLoading')}>
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" aria-hidden />
                  {t('wizard.previewLoading')}
                </p>
              </div>
            ) : (
              <BillingPreviewView draft={draft} locale={locale} />
            )}
            {nothingToInvoice ? (
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200" data-testid="billing-wizard-nothing">
                {locale === 'fr' ? 'Rien à facturer pour le moment : saisissez un avancement ou choisissez un autre type de facture.' : 'Nothing to invoice yet: record progress or choose another invoice type.'}
              </p>
            ) : null}
            {formAlert}
            {footer(
              <>
                {cancelButton}
                {backButton(isAdvance ? 2 : 1)}
                <Button type="submit" className="min-h-11 sm:min-h-9" disabled={!draft || previewing || nothingToInvoice || Boolean(formError)} data-testid="billing-wizard-next">
                  {t('wizard.next')}
                </Button>
              </>
            )}
          </form>
        ) : null}

        {step === 4 && draft ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void issue(false);
            }}
            noValidate
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="billing-wizard-date">{t('issue.dateLabel')}</Label>
                <Input
                  id="billing-wizard-date"
                  type="date"
                  max={today}
                  required
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                  aria-invalid={Boolean(fieldErrors.date)}
                  aria-describedby={fieldErrors.date ? 'billing-wizard-date-error' : undefined}
                  data-testid="billing-wizard-date"
                />
                {errorText('date')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="billing-wizard-due">{t('issue.dueDateLabel')}</Label>
                <Input
                  id="billing-wizard-due"
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                  aria-invalid={Boolean(fieldErrors.dueDate)}
                  aria-describedby={fieldErrors.dueDate ? 'billing-wizard-dueDate-error' : 'billing-wizard-due-hint'}
                />
                {fieldErrors.dueDate ? errorText('dueDate') : <p id="billing-wizard-due-hint" className="text-xs text-muted-foreground">{t('issue.dueDateHint')}</p>}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="billing-wizard-subject">{t('issue.subjectLabel')}</Label>
              <Input
                id="billing-wizard-subject"
                maxLength={200}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                aria-invalid={Boolean(fieldErrors.subject)}
                aria-describedby={fieldErrors.subject ? 'billing-wizard-subject-error' : undefined}
              />
              {errorText('subject')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="billing-wizard-notes">{locale === 'fr' ? 'Notes / conditions (facultatif)' : 'Notes / conditions (optional)'}</Label>
              <Textarea
                id="billing-wizard-notes"
                rows={3}
                maxLength={2000}
                value={notes}
                onChange={(event) => setTypedNotes(event.target.value)}
                aria-invalid={Boolean(fieldErrors.notes)}
                aria-describedby={fieldErrors.notes ? 'billing-wizard-notes-error' : undefined}
                data-testid="billing-wizard-notes"
              />
              {errorText('notes')}
            </div>
            <EmailChipsInput id="billing-wizard-recipients" label={t('issue.recipientsLabel')} hint={t('issue.recipientsHint')} value={recipients} onChange={setRecipients} locale={locale} disabled={issuing !== null} testId="billing-recipients" />
            {errorText('recipients')}
            <EmailChipsInput id="billing-wizard-cc" label={t('issue.ccLabel')} hint={t('issue.ccHint')} value={cc} onChange={setCc} locale={locale} disabled={issuing !== null} testId="billing-cc" />
            {errorText('cc')}

            {!prefill?.scheduleEntryId && stepChoices.length > 0 ? (
              <div className="space-y-1.5" data-testid="billing-wizard-schedule-step">
                <Label htmlFor="billing-wizard-step">{locale === 'fr' ? "Étape de l'échéancier" : 'Schedule step'}</Label>
                <select
                  id="billing-wizard-step"
                  className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm sm:h-9"
                  value={scheduleEntryId ?? ''}
                  onChange={(event) => setChosenStepId(event.target.value)}
                  disabled={issuing !== null}
                >
                  <option value="">{locale === 'fr' ? 'Aucune étape (rapprochement automatique)' : 'No step (automatic match)'}</option>
                  {stepChoices.map((entry) => {
                    const done = entry.status === 'issued' || entry.status === 'skipped' || entry.status === 'closed';
                    const name = entry.label?.trim() || translate(locale, `billing.ui.schedule.type.${entry.type}`);
                    // Client report 24 Dec 2026 P3-11: the amount of the step, not only its share.
                    const amount = entry.mode === 'percent' && typeof entry.value === 'number' ? Math.round((draft.after.CT * entry.value) / 100) : typeof entry.value === 'number' ? entry.value : null;
                    const valueLabel = `${entry.mode === 'percent' && typeof entry.value === 'number' ? ` ${entry.value} %` : ''}${amount !== null && amount > 0 ? ` · ${formatCents(locale, amount)} ${locale === 'fr' ? 'HT' : 'excl. VAT'}` : ''}`;
                    const date = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC' }).format(new Date(`${entry.plannedDate}T00:00:00Z`));
                    const state = entry.status === 'issued' ? (locale === 'fr' ? ' — déjà facturée' : ' — already invoiced') : entry.status === 'skipped' ? (locale === 'fr' ? ' — ignorée' : ' — skipped') : entry.status === 'closed' ? (locale === 'fr' ? ' — clôturée' : ' — closed') : '';
                    return (
                      <option key={entry._id} value={entry._id} disabled={done}>
                        {`${name}${valueLabel} · ${date}${state}`}
                      </option>
                    );
                  })}
                </select>
                <p className="text-xs text-muted-foreground">
                  {chosenStep
                    ? (locale === 'fr' ? "L'étape passera à « Facturée » avec cette facture." : 'The step will be marked « Invoiced » with this invoice.')
                    : stepChoices.some((entry) => entry.status === 'planned' || entry.status === 'proposed')
                      ? (locale === 'fr' ? "Aucune étape choisie : l'échéancier ne sera mis à jour que si le montant correspond exactement à une étape." : 'No step chosen: the schedule is only updated when the amount matches a step exactly.')
                      : (locale === 'fr' ? "Toutes les étapes sont déjà facturées ou clôturées : cette facture s'ajoute à l'échéancier." : 'Every step is already invoiced or closed: this invoice comes on top of the schedule.')}
                </p>
              </div>
            ) : null}
            {invoicedTwice ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100" role="alert" data-testid="billing-step-already-invoiced">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p>
                  {locale === 'fr'
                    ? `Ce montant correspond à l'étape « ${invoicedTwice.label?.trim() || translate(locale, `billing.ui.schedule.type.${invoicedTwice.type}`)}${invoicedTwice.mode === 'percent' && typeof invoicedTwice.value === 'number' ? ` ${invoicedTwice.value} %` : ''} », déjà facturée : elle ne peut pas être facturée une deuxième fois. Choisissez une étape ouverte ci-dessus, annulez la première facture par un avoir, ou ajoutez une étape à l'échéancier.`
                    : `This amount is that of the step « ${invoicedTwice.label?.trim() || translate(locale, `billing.ui.schedule.type.${invoicedTwice.type}`)}${invoicedTwice.mode === 'percent' && typeof invoicedTwice.value === 'number' ? ` ${invoicedTwice.value} %` : ''} », already invoiced: it cannot be invoiced a second time. Choose an open step above, cancel the first invoice with a credit note, or add a step to the schedule.`}
                </p>
              </div>
            ) : null}
            {clientHasAddress === false ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100" role="alert" data-testid="billing-missing-address-warning">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div>
                  <p className="font-semibold">{locale === 'fr' ? "Adresse du client manquante" : 'Client address missing'}</p>
                  <p>
                    {locale === 'fr'
                      ? "Le client facturé n'a pas d'adresse. Une facture émise ne peut plus être modifiée : complétez la fiche client avant d'émettre."
                      : 'The billed client has no postal address. An issued invoice cannot be changed: complete the client record before issuing.'}
                  </p>
                  {billedClientId ? (
                    <a href={`/clients/${billedClientId}`} target="_blank" rel="noreferrer" className="font-medium underline">
                      {locale === 'fr' ? 'Ouvrir la fiche client' : 'Open the client record'}
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" role="note" data-testid="billing-immutable-warning">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div>
                <p className="font-semibold">{t('issue.warningTitle')}</p>
                <p>{t('issue.warning')}</p>
              </div>
            </div>
            {formAlert}
            {footer(
              <>
                {cancelButton}
                {backButton(3)}
                <Button type="submit" variant="secondary" className="min-h-11 sm:min-h-9" disabled={issuing !== null || Boolean(invoicedTwice)} data-testid="billing-issue-confirm">
                  {issuing === 'issue' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {issuing === 'issue' ? t('issue.issuing') : t('issue.issueOnly')}
                </Button>
                <Button type="button" className="min-h-11 sm:min-h-9" disabled={issuing !== null || Boolean(invoicedTwice)} onClick={() => void issue(true)} data-testid="billing-issue-send">
                  {issuing === 'send' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
                  {issuing === 'send' ? t('issue.issuing') : t('issue.issueAndSend')}
                </Button>
              </>
            )}
          </form>
        ) : null}
      </div>
    </BillingDialog>
  );
}
