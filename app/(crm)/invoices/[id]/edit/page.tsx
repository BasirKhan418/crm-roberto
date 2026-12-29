'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';

import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import LineItemsBuilder from '@/components/quotes/LineItemsBuilder';
import QuoteTotals from '@/components/quotes/QuoteTotals';
import type { QuoteLineItem } from '@/components/quotes/LineItemRow';
import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { computeQuoteLine } from '@/lib/quote-calculations';
import { structureFieldsOf } from '@/lib/quotes/structured-editor';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { useAuthMe } from '@/hooks/useAuthMe';
import { emptyVehicleValue, VehiclePicker, vehiclePayload, type VehiclePickerValue } from '@/components/vehicles/VehiclePicker';
import { usesVehicles } from '@/lib/industry/modules';
import type { VehicleSnapshot } from '@/lib/vehicles/format';
import { quoteSubjectPlaceholder } from '@/lib/industry/quote-subject';
import { ValidateInvoiceDialog } from '@/components/invoices/ValidateInvoiceDialog';
import { FIELD_ERROR_CLASS, RequiredLegend, RequiredMark } from '@/components/ui/required-mark';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';
import { CheckCircle2Icon, Loader2Icon, SendIcon } from 'lucide-react';
import { discountPercentText } from '@/components/quotes/StructuredLinesTable';
import { formatPercentNumber } from '@/lib/i18n/number-format';

type InvoiceStatus = 'draft' | 'unpaid' | 'partial_paid' | 'paid' | 'overdue';

interface InvoiceEditData {
  _id: string;
  invoiceNumber: string;
  clientId?: string | null;
  /** Garage sector: the vehicle printed on the invoice. */
  vehicleId?: string | null;
  vehicleSnapshot?: VehicleSnapshot | null;
  quoteId?: string | null;
  date: string;
  dueDate?: string | null;
  sentAt?: string | null;
  subject?: string | null;
  /** M07-D19: project invoices, credit notes and credited invoices are immutable (the API answers 409). */
  invoiceKind?: string | null;
  creditedAmountExclTax?: number | null;
  notes?: string | null;
  status: InvoiceStatus;
  lineItems: Array<{
    _id?: string;
    lineType?: 'catalog' | 'custom' | 'free_text' | 'item';
    name: string;
    quantity: number;
    unitPriceExcludingTax: number;
    baseUnitPriceExcludingTax: number;
    discountPercentage: number;
    vatRate: number;
    totalExcludingTaxBeforeDiscount: number;
    discountAmountExcludingTax: number;
    totalExcludingTax: number;
    vatAmount: number;
    totalIncludingTax: number;
    kind?: string | null;
    number?: string | null;
    level?: number | null;
    unit?: string | null;
    sourceRowId?: string | null;
  }>;
}

interface InvoiceApiResponse {
  success: boolean;
  message?: string;
  data?: InvoiceEditData;
}

function getTodayDateInputValue(): string {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function EditInvoicePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const vehiclesOn = usesVehicles(user);
  // G-08: an example from the company's trade, never a fixed IT example.
  const subjectPlaceholder = quoteSubjectPlaceholder({ locale, industryKey: user?.industryKey, terminology: user?.terminology });

  const t = {
    en: {
      shellTitle: 'Edit Invoice',
      title: 'Edit invoice',
      subtitle: 'The draft stays editable until it is validated.',
      back: 'Back to invoice',
      invoiceNumber: 'Invoice number',
      date: 'Date',
      dueDate: 'Due date',
      subject: 'Object',
      dueDateRequired: 'Due date is mandatory',
      dueDateMin: 'Due date cannot be earlier than today',
      lineItems: 'Line items',
      no: '#',
      description: 'Description',
      qty: 'Qty',
      unitExcl: 'Unit excl.',
      discount: 'Discount %',
      vatRate: 'VAT %',
      lineTotal: 'Total',
      notes: 'Notes',
      notesPlaceholder: 'Add payment or legal notes...',
      save: 'Save as draft',
      validateInvoice: 'Validate invoice',
      validateAndSend: 'Validate and send',
      actionsHint: 'A draft stays editable and has no number. Validating gives the final number and locks the invoice.',
      validated: (number: string) => `Invoice validated: ${number}`,
      validateFailed: 'The draft is saved, but the invoice could not be validated.',
      saving: 'Saving...',
      saved: 'Invoice updated successfully',
      loadFailed: 'Failed to load invoice',
      updateFailed: 'Failed to update invoice',
      locked: 'Only unsent manual invoices can be edited',
      notesOnlyInfo: 'This draft was created from a quote: its lines and amounts are those of the quote. Only the notes can be changed.',
      readOnlyInfo: 'This invoice is read-only because it was created from a quote or has already been sent.',
    },
    fr: {
      shellTitle: 'Modifier la facture',
      title: 'Modifier la facture',
      subtitle: 'Le brouillon reste modifiable jusqu’à sa validation.',
      back: 'Retour \u00e0 la facture',
      invoiceNumber: 'Num\u00e9ro de facture',
      date: 'Date',
      dueDate: '\u00c9ch\u00e9ance',
      subject: 'Objet',
      dueDateRequired: "L'\u00e9ch\u00e9ance est obligatoire",
      dueDateMin: "L'\u00e9ch\u00e9ance ne peut pas être antérieure à aujourd'hui",
      lineItems: 'Lignes',
      no: '#',
      description: 'Description',
      qty: 'Qte',
      unitExcl: 'Unitaire HT',
      discount: 'Remise %',
      vatRate: 'TVA %',
      lineTotal: 'Total',
      notes: 'Notes',
      notesPlaceholder: 'Ajoutez des notes de paiement ou l\u00e9gales...',
      save: 'Enregistrer en brouillon',
      validateInvoice: 'Valider la facture',
      validateAndSend: 'Valider et envoyer',
      actionsHint: 'Un brouillon reste modifiable et n’a pas de numéro. La validation attribue le numéro définitif et verrouille la facture.',
      validated: (number: string) => `Facture validée : ${number}`,
      validateFailed: 'Le brouillon est enregistré, mais la facture n’a pas pu être validée.',
      saving: 'Enregistrement...',
      saved: 'Facture mise \u00e0 jour avec succ\u00e8s',
      loadFailed: 'Impossible de charger la facture',
      updateFailed: 'Impossible de mettre \u00e0 jour la facture',
      locked: 'Seules les factures manuelles non envoy\u00e9es peuvent \u00eatre modifi\u00e9es',
      notesOnlyInfo: 'Ce brouillon provient d’un devis : ses lignes et ses montants sont ceux du devis. Seules les notes sont modifiables.',
      readOnlyInfo: 'Cette facture est en lecture seule car elle provient d\'un devis ou a d\u00e9j\u00e0 \u00e9t\u00e9 envoy\u00e9e.',
    },
  }[locale as 'en' | 'fr'];

  const [invoice, setInvoice] = useState<InvoiceEditData | null>(null);
  const [subject, setSubject] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueDateError, setDueDateError] = useState<string | null>(null);
  const [lineItems, setLineItems] = useState<QuoteLineItem[]>([]);
  const [notes, setNotes] = useState('');
  const [vehicle, setVehicle] = useState<VehiclePickerValue>(emptyVehicleValue);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // Client report 27 Dec 2026: « Valider la facture » / « Valider et envoyer » from the draft being edited.
  const [validateIntent, setValidateIntent] = useState<'validate' | 'send' | null>(null);
  const [addressMissing, setAddressMissing] = useState(false);
  const [linesMissing, setLinesMissing] = useState(false);
  const can = (action: 'edit' | 'manage') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'invoices', action });
  const [error, setError] = useState<string | null>(null);
  const todayDateInputValue = getTodayDateInputValue();

  useEffect(() => {
    if (!params?.id) {
      return;
    }

    let cancelled = false;

    async function loadInvoice() {
      setLoading(true);
      setError(null);

      try {
        const response = await fetch(`/api/invoices/${params.id}`, { cache: 'no-store' });
        const payload = (await response.json()) as InvoiceApiResponse;
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(localizeServerMessage(payload.message || t.loadFailed));
        }

        // M07-D19: an immutable invoice (project kind, credit note, or already credited) has no edit page: back to
        // its detail page, which shows the immutability notice and the credit-note path.
        // Client report 17 Dec 2026 (I8): only a draft has an edit page.
        if (payload.data.status !== 'draft' || (payload.data.invoiceKind ?? 'standard') !== 'standard' || Number(payload.data.creditedAmountExclTax ?? 0) > 0) {
          if (!cancelled) router.replace(`/invoices/${payload.data._id}`);
          return;
        }

        if (!cancelled) {
          setInvoice(payload.data);
          setSubject(payload.data.subject ?? '');
          setDueDate(payload.data.dueDate ? new Date(payload.data.dueDate).toISOString().slice(0, 10) : '');
          setLineItems(
            payload.data.lineItems.map((item) => ({
              lineType: item.lineType ?? 'custom',
              productId: null,
              productImageUrl: null,
              name: item.name,
              quantity: item.quantity,
              baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
              unitPriceExcludingTax: item.unitPriceExcludingTax,
              discountPercentage: item.discountPercentage,
              vatRate: item.vatRate,
              // Test report C6: keep the unit (and the line structure) when the invoice is edited.
              ...structureFieldsOf(item),
            }))
          );
          setNotes(payload.data.notes ?? '');
          setVehicle({
            vehicleId: payload.data.vehicleId ? String(payload.data.vehicleId) : null,
            mileageKm: payload.data.vehicleSnapshot?.mileageKm != null ? String(payload.data.vehicleSnapshot.mileageKm) : '',
          });
        }
      } catch (fetchError) {
        if (!cancelled) {
          setError(fetchError instanceof Error ? fetchError.message : t.loadFailed);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadInvoice();

    return () => {
      cancelled = true;
    };
  }, [params?.id, router, t.loadFailed]);

  function checkForm(): boolean {
    setLinesMissing(false);
    if (notesOnly) return true;
    if (!dueDate) {
      const message = t.dueDateRequired;
      setDueDateError(message);
      toast.error(message);
      return false;
    }

    if (dueDate < todayDateInputValue) {
      const message = t.dueDateMin;
      setDueDateError(message);
      toast.error(message);
      return false;
    }

    if (lineItems.length === 0 || lineItems.some((line) => !line.name.trim())) {
      toast.error(locale === 'fr' ? 'Chaque ligne doit avoir une description' : 'Each line item must have a description');
      setLinesMissing(true);
      return false;
    }
    return true;
  }

  function askValidation(intent: 'validate' | 'send') {
    if (!checkForm()) return;
    setAddressMissing(false);
    setValidateIntent(intent);
  }

  /** Saves the draft, then validates it when asked (same route as the invoice page: number, lock, address check). */
  async function handleSave(intent: 'draft' | 'validate' | 'send' = 'draft') {
    if (!invoice || saving || !checkForm()) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch(`/api/invoices/${invoice._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          notesOnly
            ? { notes: notes.trim() || null }
            : { subject: subject.trim() || null, dueDate, lineItems, notes: notes.trim() || null, ...vehiclePayload(vehiclesOn, vehicle) }
        ),
      });

      const payload = (await response.json()) as InvoiceApiResponse;
      if (!response.ok || !payload.success) {
        throw new Error(localizeServerMessage(payload.message || t.updateFailed));
      }

      if (intent !== 'draft') {
        const issued = await fetch(`/api/invoices/${invoice._id}/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmMissingAddress: addressMissing }),
        });
        const answer = (await issued.json().catch(() => null)) as { success?: boolean; code?: string; message?: string; data?: { invoiceNumber?: string } } | null;
        if (answer?.code === 'missing_client_address') {
          // The same dialog, now with the warning: « Valider sans adresse » or cancel.
          setAddressMissing(true);
          return;
        }
        if (!issued.ok || !answer?.success) {
          setValidateIntent(null);
          toast.error(answer?.message ? localizeServerMessage(answer.message) : t.validateFailed, answer?.message ? { description: t.validateFailed } : undefined);
          return;
        }
        toast.success(t.validated(formatInvoiceDisplayNumber(locale as 'en' | 'fr', answer.data?.invoiceNumber ?? '')));
        router.push(intent === 'send' ? `/invoices/${invoice._id}?action=send` : `/invoices/${invoice._id}`);
        return;
      }

      toast.success(t.saved);
      router.push(`/invoices/${invoice._id}`);
    } catch (updateError) {
      // The form stays on screen with what was typed (it used to be replaced by the message).
      setValidateIntent(null);
      toast.error(updateError instanceof Error ? updateError.message : t.updateFailed);
    } finally {
      setSaving(false);
    }
  }

  const isEditable = Boolean(invoice && invoice.status === 'draft' && !invoice.quoteId);
  // Client report 27 Dec 2026: a draft made from a quote keeps the quote's lines, but its notes stay editable.
  const notesOnly = Boolean(invoice && invoice.status === 'draft' && invoice.quoteId);
  const canSave = isEditable || notesOnly;
  const lineComputed = (invoice?.lineItems ?? []).map((item) =>
    computeQuoteLine({
      quantity: item.quantity,
      unitPriceExcludingTax: item.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
      discountPercentage: item.discountPercentage,
      vatRate: item.vatRate,
    })
  );

  return (
    <CrmShell title={t.shellTitle}>
      {loading ? (
        <div className="space-y-2">
          <div className="h-8 w-52 animate-pulse rounded bg-muted" />
          <div className="h-40 animate-pulse rounded-xl bg-muted" />
        </div>
      ) : null}

      {!loading && error ? <ErrorMessage message={error} /> : null}

      {!loading && !error && invoice ? (
        <section className="space-y-4">
          <header className="rounded-xl border border-border/70 bg-linear-to-b from-background to-secondary/30 p-4 sm:p-5">
            <button
              type="button"
              className="mb-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => router.push(`/invoices/${invoice._id}`)}
            >
              {t.back}
            </button>
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{t.title}</h1>
            <p className="text-sm text-muted-foreground">{t.subtitle}</p>
            <RequiredLegend />
          </header>

          <section className="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
            {!isEditable ? (
              <div className="mb-4 rounded-lg border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-sm text-amber-900 dark:border-amber-700/40 dark:bg-amber-950/30 dark:text-amber-200">
                {notesOnly ? t.notesOnlyInfo : t.readOnlyInfo}
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="invoice-number">{t.invoiceNumber}</Label>
                <Input id="invoice-number" value={formatInvoiceDisplayNumber(locale as 'en' | 'fr', invoice.invoiceNumber)} readOnly className="bg-muted/40" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invoice-date">{t.date}</Label>
                <Input id="invoice-date" type="date" value={new Date(invoice.date).toISOString().slice(0, 10)} readOnly className="bg-muted/40" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="invoice-subject">{t.subject}</Label>
                <Input
                  id="invoice-subject"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  placeholder={subjectPlaceholder}
                  disabled={!isEditable}
                  className={!isEditable ? 'bg-muted/40' : undefined}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invoice-due-date">{t.dueDate}<RequiredMark /></Label>
                <Input
                  id="invoice-due-date"
                  type="date"
                  min={todayDateInputValue}
                  value={dueDate}
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    setDueDate(nextValue);
                    if (!nextValue) {
                      setDueDateError(null);
                      return;
                    }
                    setDueDateError(nextValue < todayDateInputValue ? t.dueDateMin : null);
                  }}
                  aria-required
                  aria-invalid={Boolean(dueDateError)}
                  disabled={!isEditable}
                  className={cn(!isEditable && 'bg-muted/40', dueDateError && FIELD_ERROR_CLASS)}
                />
                {dueDateError ? <p className="text-xs text-destructive">{dueDateError}</p> : null}
              </div>
            </div>

            {vehiclesOn ? (
              <div className="mt-4">
                <VehiclePicker clientId={invoice.clientId ?? null} value={vehicle} onChange={setVehicle} disabled={!isEditable} idPrefix="invoice-edit" currentLabel={invoice.vehicleSnapshot?.plate ?? null} />
              </div>
            ) : null}

            <div className="mt-4 space-y-1.5">
              <Label htmlFor="invoice-notes">{t.notes}</Label>
              <textarea
                id="invoice-notes"
                className="mt-1 min-h-28 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                placeholder={t.notesPlaceholder}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                disabled={!canSave}
              />
            </div>

            <section className="mt-4 overflow-hidden rounded-xl border border-border/70 bg-background p-4">
              <h2 className="mb-3 font-heading text-base font-semibold">{t.lineItems}<RequiredMark /></h2>
              {isEditable ? (
                <>
                  <LineItemsBuilder mode="invoice" highlightMissing={linesMissing} lineItems={lineItems} onChange={setLineItems} />
                  <div className="mt-4">
                    <QuoteTotals lineItems={lineItems} />
                  </div>
                </>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-secondary/30 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">{t.no}</th>
                        <th className="px-3 py-2 text-left font-medium">{t.description}</th>
                        <th className="px-3 py-2 text-right font-medium">{t.qty}</th>
                        <th className="px-3 py-2 text-right font-medium">{t.unitExcl}</th>
                        <th className="px-3 py-2 text-right font-medium">{t.discount}</th>
                        <th className="px-3 py-2 text-right font-medium">{t.vatRate}</th>
                        <th className="px-3 py-2 text-right font-medium">{t.lineTotal}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoice.lineItems.map((item, index) => {
                        if (item.lineType === 'free_text') {
                          return (
                            <tr key={item._id || `free-text-${index}`} className="border-t border-border/60 bg-secondary/10">
                              <td className="px-3 py-3 font-medium text-muted-foreground" colSpan={7}>
                                {item.name}
                              </td>
                            </tr>
                          );
                        }

                        const computed = lineComputed[index] ?? null;

                        return (
                          <tr key={item._id || `${item.name}-${index}`} className="border-t border-border/60 odd:bg-background even:bg-secondary/10">
                            <td className="px-3 py-2">{index + 1}</td>
                            <td className="px-3 py-2 font-medium">{item.name}</td>
                            <td className="px-3 py-2 text-right">{item.quantity}</td>
                            <td className="px-3 py-2 text-right"><PriceDisplay cents={computed?.baseUnitPriceExcludingTax ?? item.baseUnitPriceExcludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></td>
                            <td className="px-3 py-2 text-right">{discountPercentText(computed?.discountPercentage ?? item.discountPercentage, locale)}</td>
                            <td className="px-3 py-2 text-right">{formatPercentNumber(locale, Number(item.vatRate) || 0)}</td>
                            <td className="px-3 py-2 text-right font-semibold"><PriceDisplay cents={computed?.totalExcludingTax ?? item.totalExcludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="mt-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button type="button" variant="outline" className="h-10" onClick={() => void handleSave()} disabled={saving || !canSave} data-testid="invoice-save-draft">
                  {saving && !validateIntent ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {saving && !validateIntent ? t.saving : t.save}
                </Button>
                {canSave && can('edit') ? (
                  <Button type="button" variant={can('manage') ? 'secondary' : 'default'} className="h-10" onClick={() => askValidation('validate')} disabled={saving} data-testid="invoice-validate">
                    <CheckCircle2Icon className="size-4" aria-hidden />
                    {t.validateInvoice}
                  </Button>
                ) : null}
                {canSave && can('edit') && can('manage') ? (
                  <Button type="button" className="h-10" onClick={() => askValidation('send')} disabled={saving} data-testid="invoice-validate-send">
                    <SendIcon className="size-4" aria-hidden />
                    {t.validateAndSend}
                  </Button>
                ) : null}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{canSave ? t.actionsHint : t.locked}</p>
              <ValidateInvoiceDialog
                open={validateIntent !== null}
                onOpenChange={(open) => (open ? undefined : setValidateIntent(null))}
                locale={locale as 'en' | 'fr'}
                busy={saving}
                addressMissing={addressMissing}
                andSend={validateIntent === 'send'}
                onConfirm={() => void handleSave(validateIntent ?? 'draft')}
              />
            </div>
          </section>
        </section>
      ) : null}
    </CrmShell>
  );
}
