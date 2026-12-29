'use client';

import { useCallback, useEffect, useState } from 'react';
import { clientAddressMissing } from '@/lib/invoices/mandatory';
import type { ClientOption } from '@/hooks/useClients';

import { CustomFieldsSection, extractCustomFieldErrors, type CustomFieldErrors } from '@/components/custom-fields/CustomFieldsSection';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import { useRouter } from 'next/navigation';

import { CheckCircle2Icon, FileTextIcon, Loader2Icon, NotebookTextIcon, SendIcon, UserRoundIcon } from 'lucide-react';
import { toast } from 'sonner';

import ClientPicker from '@/components/quotes/ClientPicker';
import { VehiclePicker, vehiclePayload, type VehiclePickerValue } from '@/components/vehicles/VehiclePicker';
import { usesVehicles } from '@/lib/industry/modules';
import LineItemsBuilder from '@/components/quotes/LineItemsBuilder';
import type { QuoteLineItem } from '@/components/quotes/LineItemRow';
import QuoteTotals from '@/components/quotes/QuoteTotals';
import { ValidateInvoiceDialog } from '@/components/invoices/ValidateInvoiceDialog';
import { FIELD_ERROR_CLASS, RequiredLegend, RequiredMark } from '@/components/ui/required-mark';
import { cn } from '@/lib/utils';
import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { addDaysIso, useCompanyDefaults, useDefaultNotes, type CompanyDefaultsResponse } from '@/hooks/useCompanyDefaults';
import { hasModuleActionAccess } from '@/lib/route-access';
import { formatInvoiceDisplayNumber, translate } from '@/lib/i18n/messages';
import { AbandonFormDialog } from '@/components/navigation/AbandonFormDialog';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { quoteSubjectPlaceholder } from '@/lib/industry/quote-subject';
import { companyText } from '@/lib/i18n/company-text';

interface InvoiceFormProps {
  defaultClientId?: string;
  defaultQuoteId?: string;
  defaultDueDate?: string;
  /** Garage: "New invoice" from a vehicle / repair order prefills the vehicle and links the repair order. */
  defaultVehicleId?: string;
  defaultProjectId?: string;
}

export default function InvoiceForm({ defaultClientId, defaultQuoteId, defaultDueDate, defaultVehicleId, defaultProjectId }: InvoiceFormProps) {
  const router = useRouter();
  const { locale } = useLocale();

  const t = companyText({
    en: {
      title: 'New invoice',
      subtitle: 'Create an invoice from line items or convert a signed quote.',
      backToInvoices: 'Back to invoices',
      invoiceNumber: 'Invoice number',
      date: 'Date',
      dueDate: 'Due date',
      client: 'Client',
      subject: 'Object',
      lineItems: 'Products / Services',
      notes: 'Notes',
      notesPlaceholder: 'Add payment or legal notes...',
      notesFromQuoteHint: 'Empty: the notes of the quote or, without any, the default notes of the company.',
      saveDraft: 'Save as draft',
      validateInvoice: 'Validate invoice',
      validateAndSend: 'Validate and send',
      actionsHint: 'A draft stays editable and has no number. Validating gives the final number and locks the invoice.',
      creating: 'Saving...',
      createSuccess: 'Invoice saved as draft',
      validated: (number: string) => `Invoice validated: ${number}`,
      validateFailed: 'The invoice is saved as a draft, but it could not be validated.',
      createFailed: 'Failed to create invoice',
      clientRequired: 'Client is required',
      dateRequired: 'Date is required',
      dueDateRequired: 'Due date is mandatory',
      dueDateInvalid: 'Due date must be after invoice date',
      datePast: 'Invoice date cannot be in the past',
      dueDatePast: 'Due date cannot be in the past',
      lineItemsRequired: 'At least one line item is required',
      subjectRequired: 'Object is required',
      lineItemNameRequired: 'Each line item must have a name',
      fromQuoteTitle: 'Convert signed quote',
      fromQuoteText: 'This invoice will be created directly from the selected quote.',
      quoteIdInvalid: 'Missing quote id',
      step1: 'Step 1',
      step2: 'Step 2',
      step3: 'Review',
      step4: 'Details',
    },
    fr: {
      title: 'Nouvelle facture',
      subtitle: 'Cr\u00e9ez une facture depuis des lignes ou convertissez un devis sign\u00e9.',
      backToInvoices: 'Retour aux factures',
      invoiceNumber: 'Num\u00e9ro de facture',
      date: 'Date',
      dueDate: '\u00c9ch\u00e9ance',
      client: 'Client',
      subject: 'Objet',
      lineItems: 'Produits / Services',
      notes: 'Notes',
      notesPlaceholder: 'Ajoutez des notes de paiement ou l\u00e9gales...',
      notesFromQuoteHint: 'Vide : les notes du devis ou, à défaut, les notes par défaut de l’entreprise.',
      saveDraft: 'Enregistrer en brouillon',
      validateInvoice: 'Valider la facture',
      validateAndSend: 'Valider et envoyer',
      actionsHint: 'Un brouillon reste modifiable et n’a pas de numéro. La validation attribue le numéro définitif et verrouille la facture.',
      creating: 'Enregistrement...',
      createSuccess: 'Facture enregistrée en brouillon',
      validated: (number: string) => `Facture validée : ${number}`,
      validateFailed: 'La facture est enregistrée en brouillon, mais elle n’a pas pu être validée.',
      createFailed: 'Impossible de cr\u00e9er la facture',
      clientRequired: 'Le client est requis',
      dateRequired: 'La date est requise',
      dueDateRequired: "L'\u00e9ch\u00e9ance est obligatoire",
      dueDateInvalid: "L'\u00e9ch\u00e9ance doit \u00eatre post\u00e9rieure \u00e0 la date de facture",
      datePast: 'La date de facture ne peut pas \u00eatre dans le pass\u00e9',
      dueDatePast: "L'\u00e9ch\u00e9ance ne peut pas \u00eatre dans le pass\u00e9",
      lineItemsRequired: 'Au moins une ligne est requise',
      subjectRequired: "L'objet est requis",
      lineItemNameRequired: 'Chaque ligne doit avoir un nom',
      fromQuoteTitle: 'Convertir un devis sign\u00e9',
      fromQuoteText: 'Cette facture sera cr\u00e9\u00e9e directement depuis le devis s\u00e9lectionn\u00e9.',
      quoteIdInvalid: 'Identifiant du devis manquant',
      step1: '\u00c9tape 1',
      step2: '\u00c9tape 2',
      step3: 'R\u00e9capitulatif',
      step4: 'D\u00e9tails',
    },
  }[locale], locale);

  const todayIso = new Date().toISOString().slice(0, 10);

  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [clientId, setClientId] = useState(defaultClientId ?? '');
  const [subject, setSubject] = useState('');
  const [date, setDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState(defaultDueDate ?? '');
  const [lineItems, setLineItems] = useState<QuoteLineItem[]>([]);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [customFields, setCustomFields] = useState<CustomFieldValues>({});
  const [customFieldErrors, setCustomFieldErrors] = useState<CustomFieldErrors | null>(null);
  const [vehicle, setVehicle] = useState<VehiclePickerValue>({ vehicleId: defaultVehicleId ?? null, mileageKm: '' });
  // M02/F5: company defaults prefill the due date (date + payment terms days) and the VAT of new lines.
  const { user } = useAuthMe();
  const vehiclesOn = usesVehicles(user);
  // G-08: an example from the company's trade, never a fixed IT example.
  const subjectPlaceholder = quoteSubjectPlaceholder({ locale, industryKey: user?.industryKey, terminology: user?.terminology });
  const canReadDefaults = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'view' });
  const { data: companyDefaults } = useCompanyDefaults(canReadDefaults);
  const [appliedDefaults, setAppliedDefaults] = useState<CompanyDefaultsResponse | null>(null);
  const [dueDateTouched, setDueDateTouched] = useState(Boolean(defaultDueDate));
  if (companyDefaults && companyDefaults !== appliedDefaults) {
    setAppliedDefaults(companyDefaults);
    if (!dueDateTouched && date) setDueDate(addDaysIso(date, companyDefaults.defaults.paymentTermsDays));
  }

  const convertFromQuote = Boolean(defaultQuoteId);
  // Client report 27 Dec 2026: the company's default notes, editable here. An invoice made from a quote keeps the
  // quote's notes (the server falls back to the default when the quote has none).
  const defaultNotes = useDefaultNotes('invoice', !convertFromQuote);
  const [appliedNotes, setAppliedNotes] = useState('');
  if (defaultNotes && !appliedNotes) {
    setAppliedNotes(defaultNotes);
    if (!notes.trim()) setNotes(defaultNotes);
  }
  // « Valider la facture » / « Valider et envoyer »: allowed to whoever may issue (edit) and send (manage) an invoice.
  const can = (action: 'edit' | 'manage') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'invoices', action });
  const [validateIntent, setValidateIntent] = useState<'validate' | 'send' | null>(null);
  // Client report 17 Dec 2026 (I8): warn as soon as a client without an address is picked.
  const [selectedClientAddressMissing, setSelectedClientAddressMissing] = useState(false);
  const handleClientSelected = useCallback((client: ClientOption | null) => {
    setSelectedClientAddressMissing(client ? clientAddressMissing(client) : false);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function fetchNextNumber() {
      try {
        const response = await fetch('/api/invoices/next-number');
        const payload = (await response.json()) as { invoiceNumber?: string };
        if (!cancelled) {
          setInvoiceNumber(payload.invoiceNumber || `FAC-${new Date().getFullYear()}-001`);
        }
      } catch {
        if (!cancelled) {
          setInvoiceNumber(`FAC-${new Date().getFullYear()}-001`);
        }
      }
    }

    fetchNextNumber();
    return () => {
      cancelled = true;
    };
  }, []);

  function validate() {
    const nextErrors: Record<string, string> = {};

    if (!dueDate) {
      nextErrors.dueDate = t.dueDateRequired;
    }

    if (convertFromQuote) {
      if (!defaultQuoteId) {
        nextErrors.quoteId = t.quoteIdInvalid;
      }

      setErrors(nextErrors);
      return Object.keys(nextErrors).length === 0;
    }

    if (!clientId) {
      nextErrors.clientId = t.clientRequired;
    }

    if (!subject.trim()) {
      nextErrors.subject = t.subjectRequired;
    }

    if (!date) {
      nextErrors.date = t.dateRequired;
    } else if (date < todayIso) {
      nextErrors.date = t.datePast;
    }

    if (dueDate && dueDate < todayIso) {
      nextErrors.dueDate = t.dueDatePast;
    } else if (dueDate && date && new Date(dueDate).getTime() < new Date(date).getTime()) {
      nextErrors.dueDate = t.dueDateInvalid;
    }

    if (lineItems.length === 0) {
      nextErrors.lineItems = t.lineItemsRequired;
    }

    for (let index = 0; index < lineItems.length; index += 1) {
      if (!lineItems[index].name.trim()) {
        nextErrors.lineItems = t.lineItemNameRequired;
        break;
      }
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  // Client spec 21 Dec 2026 §1.1 (G1) + §1.2 (G2): leaving with typed data asks first; « Annuler » abandons.
  const isDirty =
    Boolean(subject.trim()) ||
    lineItems.length > 0 ||
    notes.trim() !== appliedNotes ||
    Boolean(clientId && clientId !== (defaultClientId ?? '')) ||
    Object.keys(customFields).length > 0;
  const leaveGuard = useUnsavedChangesGuard({ isDirty, onSave: () => handleSubmit(true) });
  const [abandonOpen, setAbandonOpen] = useState(false);

  /**
   * `leaving`: called by « Enregistrer et quitter » — the guard then goes where the user clicked.
   * `intent`: validate the draft just created (same route as the invoice page), then open the send window or not.
   */
  async function handleSubmit(leaving = false, intent: 'draft' | 'validate' | 'send' = 'draft'): Promise<boolean> {
    if (!validate()) {
      return false;
    }

    setSubmitting(true);
    setApiError(null);

    try {
      const payload = convertFromQuote
        ? {
            quoteId: defaultQuoteId,
            dueDate,
            notes: notes.trim() || null,
            customFields,
          }
        : {
            clientId,
            date,
            dueDate,
            subject: subject.trim() || null,
            lineItems,
            notes: notes.trim() || null,
            customFields,
            ...vehiclePayload(vehiclesOn, vehicle),
            ...(defaultProjectId ? { projectId: defaultProjectId } : {}),
          };

      const response = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const result = (await response.json()) as {
        _id?: string;
        success?: boolean;
        message?: string;
        data?: { _id?: string };
      };

      if (!response.ok) {
        setCustomFieldErrors(extractCustomFieldErrors(result));
        throw new Error(localizeServerMessage(result.message || t.createFailed));
      }

      const createdId = result._id || result.data?._id;
      if (createdId && intent !== 'draft') {
        const issued = await fetch(`/api/invoices/${createdId}/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The dialog showed the missing address of the client picked here; for a quote the invoice page asks.
          body: JSON.stringify({ confirmMissingAddress: selectedClientAddressMissing }),
        });
        const answer = (await issued.json().catch(() => null)) as { success?: boolean; code?: string; message?: string; data?: { invoiceNumber?: string } } | null;
        leaveGuard.allowLeave();
        if (issued.ok && answer?.success) {
          toast.success(t.validated(formatInvoiceDisplayNumber(locale, answer.data?.invoiceNumber ?? '')));
          router.push(intent === 'send' ? `/invoices/${createdId}?action=send` : `/invoices/${createdId}`);
          return true;
        }
        if (answer?.code === 'missing_client_address') {
          router.push(`/invoices/${createdId}?action=${intent === 'send' ? 'issue-send' : 'issue'}`);
          return true;
        }
        toast.error(answer?.message ? localizeServerMessage(answer.message) : t.validateFailed, answer?.message ? { description: t.validateFailed } : undefined);
        router.push(`/invoices/${createdId}`);
        return true;
      }
      toast.success(t.createSuccess);
      leaveGuard.allowLeave();
      if (leaving) return true;
      if (createdId) {
        router.push(`/invoices/${createdId}`);
      } else {
        router.push('/invoices');
      }
      return true;
    } catch (error) {
      setApiError(error instanceof Error ? error.message : t.createFailed);
      return false;
    } finally {
      setSubmitting(false);
      setValidateIntent(null);
    }
  }

  /** The form is checked before the confirmation, so the confirmation is the last step. */
  function askValidation(intent: 'validate' | 'send') {
    if (validate()) setValidateIntent(intent);
  }

  return (
    <section data-tour-invoice-form className="space-y-4 pb-24 lg:pb-6">
      <header className="rounded-xl border border-border/70 bg-linear-to-b from-background to-secondary/30 p-4 sm:p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="space-y-1">
            <button
              type="button"
              className="mb-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => leaveGuard.guardedPush('/invoices')}
            >
              <FileTextIcon className="size-3" />
              {t.backToInvoices}
            </button>
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{t.title}</h1>
            <p className="text-sm text-muted-foreground">{t.subtitle}</p>
            <RequiredLegend />
          </div>
        </div>

        {convertFromQuote ? (
          <div className="rounded-lg border border-sky-300/60 bg-sky-50/60 px-3 py-2 text-sm text-sky-900 dark:border-sky-700/40 dark:bg-sky-950/30 dark:text-sky-200">
            <p className="font-medium">{t.fromQuoteTitle}</p>
            <p className="text-xs opacity-90">{t.fromQuoteText}</p>
          </div>
        ) : null}

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/80 p-3">
            <Label htmlFor="invoice-number">{t.invoiceNumber}</Label>
            {/* Client report 17 Dec 2026 (I8): an invoice is created as a draft; its number is given when it is issued. */}
            <Input id="invoice-number" value={locale === 'fr' ? 'Brouillon' : 'Draft'} readOnly className="bg-muted/40" data-testid="invoice-number-draft" />
            <p className="text-xs text-muted-foreground">
              {locale === 'fr'
                ? `Numéro attribué à la validation (prochain : ${formatInvoiceDisplayNumber(locale, invoiceNumber)})`
                : `Number given when validated (next: ${formatInvoiceDisplayNumber(locale, invoiceNumber)})`}
            </p>
          </div>

          <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/80 p-3">
            <Label htmlFor="invoice-date">{t.date}<RequiredMark /></Label>
            {/* G-07: the browser's own date picker icon only. */}
            <div>
              <Input
                id="invoice-date"
                type="date"
                value={date}
                min={todayIso}
                onChange={(event) => {
                  setDate(event.target.value);
                  if (!dueDateTouched && companyDefaults && event.target.value) {
                    setDueDate(addDaysIso(event.target.value, companyDefaults.defaults.paymentTermsDays));
                  }
                }}
                aria-required
                aria-invalid={Boolean(errors.date)}
                className={cn(errors.date && FIELD_ERROR_CLASS)}
                disabled={convertFromQuote}
              />
            </div>
            {errors.date ? <p className="text-xs text-destructive">{errors.date}</p> : null}
          </div>

          <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/80 p-3">
            <Label htmlFor="invoice-due-date">{t.dueDate}<RequiredMark /></Label>
            <Input data-tour-invoice-due-date id="invoice-due-date" type="date" value={dueDate} min={date || todayIso} onChange={(event) => {
                setDueDateTouched(true);
                setDueDate(event.target.value);
              }} aria-required aria-invalid={Boolean(errors.dueDate)} className={cn(errors.dueDate && FIELD_ERROR_CLASS)} />
            {errors.dueDate ? <p className="text-xs text-destructive">{errors.dueDate}</p> : null}
          </div>
        </div>
      </header>

      {apiError ? <ErrorMessage message={apiError} /> : null}

      {/* minmax(0, …): the lines table scrolls sideways instead of widening the page. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          {!convertFromQuote ? (
            <section data-tour-invoice-client-step className="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
              <h2 className="mb-3 inline-flex items-center gap-2 font-heading text-base font-semibold">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{clientId ? '✓' : '1'}</span>
                <UserRoundIcon className="size-4 text-muted-foreground" />
                <span>{t.client}<RequiredMark /></span>
                <span className="text-xs font-normal text-muted-foreground">— {t.step1}</span>
              </h2>
              <ClientPicker
                value={clientId}
                onChange={setClientId}
                onClientSelected={handleClientSelected}
                emailDisplayMode="billing-first"
              />
              {selectedClientAddressMissing ? (
                <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200" data-testid="invoice-client-address-missing">
                  {locale === 'fr'
                    ? "Ce client n'a pas d'adresse. L'adresse du client est une mention obligatoire de la facture : complétez la fiche client avant de valider la facture."
                    : 'This client has no address. The client address is a mandatory mention on an invoice: complete the client record before validating the invoice.'}
                </p>
              ) : null}
              {errors.clientId ? <p className="mt-2 text-xs text-destructive">{errors.clientId}</p> : null}
              {vehiclesOn ? (
                <div className="mt-3">
                  <VehiclePicker clientId={clientId} value={vehicle} onChange={setVehicle} idPrefix="invoice" />
                </div>
              ) : null}
            </section>
          ) : null}

          {!convertFromQuote ? (
            <section className="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
              <Label htmlFor="invoice-subject">{t.subject}<RequiredMark /></Label>
              <Input
                id="invoice-subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder={subjectPlaceholder}
                aria-required
                aria-invalid={Boolean(errors.subject)}
                className={cn('mt-1.5', errors.subject && FIELD_ERROR_CLASS)}
              />
              {errors.subject ? <p className="mt-2 text-xs text-destructive">{errors.subject}</p> : null}
            </section>
          ) : null}

          {!convertFromQuote ? (
            <section data-tour-invoice-items-step className="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
              <h2 className="mb-3 inline-flex items-center gap-2 font-heading text-base font-semibold">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{lineItems.length > 0 ? '✓' : '2'}</span>
                <FileTextIcon className="size-4 text-muted-foreground" />
                <span>{t.lineItems}<RequiredMark /></span>
                <span className="text-xs font-normal text-muted-foreground">— {t.step2}</span>
              </h2>
              <LineItemsBuilder mode="invoice" highlightMissing={Boolean(errors.lineItems)} lineItems={lineItems} onChange={setLineItems} defaultVatRate={companyDefaults?.defaults.defaultVatRate} />
              {errors.lineItems ? <p className="mt-2 text-xs text-destructive">{errors.lineItems}</p> : null}
            </section>
          ) : null}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div data-tour-invoice-create-action className="rounded-xl border border-border/70 bg-background/95 p-4 shadow-sm">
            <div className="space-y-2">
              <Button type="button" variant="outline" data-tour-invoice-create-button className="h-11 w-full rounded-xl text-sm font-semibold" disabled={submitting} onClick={() => void handleSubmit()} data-testid="invoice-save-draft">
                {submitting && !validateIntent ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {submitting && !validateIntent ? t.creating : t.saveDraft}
              </Button>
              {can('edit') ? (
                <Button type="button" variant={can('manage') ? 'secondary' : 'default'} className="h-11 w-full rounded-xl text-sm font-semibold" disabled={submitting} onClick={() => askValidation('validate')} data-testid="invoice-validate">
                  <CheckCircle2Icon className="size-4" aria-hidden />
                  {t.validateInvoice}
                </Button>
              ) : null}
              {can('edit') && can('manage') ? (
                <Button type="button" className="h-11 w-full rounded-xl text-sm font-semibold" disabled={submitting} onClick={() => askValidation('send')} data-testid="invoice-validate-send">
                  <SendIcon className="size-4" aria-hidden />
                  {t.validateAndSend}
                </Button>
              ) : null}
              <p className="text-xs text-muted-foreground">{t.actionsHint}</p>
            </div>
            <Button type="button" variant="ghost" className="mt-2 h-10 w-full rounded-xl text-sm" disabled={submitting} onClick={() => setAbandonOpen(true)} data-testid="invoice-form-cancel">
              {translate(locale, 'abandonForm.cancel')}
            </Button>
          </div>
          <ValidateInvoiceDialog
            open={validateIntent !== null}
            onOpenChange={(open) => (open ? undefined : setValidateIntent(null))}
            locale={locale}
            busy={submitting}
            addressMissing={!convertFromQuote && selectedClientAddressMissing}
            andSend={validateIntent === 'send'}
            onConfirm={() => void handleSubmit(false, validateIntent ?? 'draft')}
          />
          <AbandonFormDialog
            open={abandonOpen}
            onOpenChange={setAbandonOpen}
            documentKind="invoice"
            onConfirm={() => {
              leaveGuard.allowLeave();
              router.push(defaultProjectId ? `/projects/${defaultProjectId}` : '/invoices');
            }}
          />

          {!convertFromQuote ? (
            <div data-tour-invoice-totals-step>
              <h2 className="mb-3 inline-flex items-center gap-2 font-heading text-base font-semibold">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">3</span>
                {t.step3}
              </h2>
              <QuoteTotals lineItems={lineItems} />
            </div>
          ) : null}

          <section className="rounded-xl border border-border/70 bg-card p-4 shadow-sm space-y-4">
            <h2 className="inline-flex items-center gap-2 font-heading text-base font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">4</span>
              {t.step4}
            </h2>

            <div className="space-y-1.5">
              <Label htmlFor="invoice-notes" className="inline-flex items-center gap-2">
                <NotebookTextIcon className="size-4 text-muted-foreground" />
                {t.notes}
              </Label>
              <textarea
                id="invoice-notes"
                className="mt-1 min-h-28 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                placeholder={t.notesPlaceholder}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
              {convertFromQuote ? <p className="text-xs text-muted-foreground">{t.notesFromQuoteHint}</p> : null}
            </div>
            <CustomFieldsSection entity="invoice" value={customFields} onChange={setCustomFields} errors={customFieldErrors} disabled={submitting} />
          </section>
        </aside>
      </div>
    </section>
  );
}
