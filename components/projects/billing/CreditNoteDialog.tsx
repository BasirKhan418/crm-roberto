'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { BillingDialog } from '@/components/projects/billing/BillingDialog';
import { TotalsBlock } from '@/components/projects/billing/BillingPreviewView';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { useDefaultNotes } from '@/hooks/useCompanyDefaults';
import { issueCreditNote, previewCreditNote, useCreditNoteContext, type CreditNoteBody, type CreditNoteContext, type CreditNotePreview } from '@/hooks/useProjectBilling';
import { CREDIT_NOTE_REASON_MAX } from '@/lib/construction/constants';
import { formatCents, parseEurosToCents, parsePositiveQuantityText, type UiLocale } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { creditNotePreviewSchema, creditNoteSchema } from '@/validators/project-billing.schema';

type Mode = 'full' | 'amount' | 'lines';

/** The request body of the current inputs, or a field error. Amounts are what the user typed (cents) or the server's. */
function bodyOf(mode: Mode, context: CreditNoteContext, amountText: string, quantities: Record<string, string>): { body: CreditNoteBody } | { error: { field: string; key: string } } {
  if (mode === 'full') return { body: { amountExclTax: context.availableExclTax } };
  if (mode === 'amount') {
    const cents = parseEurosToCents(amountText);
    return typeof cents === 'number' && cents > 0 ? { body: { amountExclTax: cents } } : { error: { field: 'amountExclTax', key: 'invalidAmount' } };
  }
  const lines: Array<{ workItemId: string; quantity: number }> = [];
  for (const line of context.lines) {
    const text = quantities[line.workItemId] ?? '';
    const quantity = parsePositiveQuantityText(text);
    if (quantity === null) continue;
    if (quantity === undefined || quantity > line.creditableQuantity) return { error: { field: `line-${line.workItemId}`, key: 'invalidQuantity' } };
    lines.push({ workItemId: line.workItemId, quantity });
  }
  return lines.length > 0 ? { body: { lines } } : { error: { field: 'lines', key: 'nothingSelected' } };
}

/**
 * M07/F3: credit note on an issued invoice — the full remaining amount, a partial amount, or (progress / final
 * invoices) quantities per work item; reason required; a server preview (POST …/credit-note/preview) before issuing
 * (testids creditnote-issue, creditnote-preview-total). The original invoice is never changed.
 */
export function CreditNoteDialog({ invoiceId, invoiceNumber, locale, onOpenChange, onIssued }: { invoiceId: string; invoiceNumber: string; locale: UiLocale; onOpenChange: (open: boolean) => void; onIssued: () => void }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `creditNotes.ui.${key}`, vars);
  const { context, isLoading, error, mutate } = useCreditNoteContext(invoiceId);
  const [mode, setMode] = useState<Mode>('full');
  const [amountText, setAmountText] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  // Client report 27 Dec 2026: the company's default notes of a credit note, editable until it is issued.
  const defaultNotes = useDefaultNotes('creditNote', true);
  const [typedNotes, setTypedNotes] = useState<string | null>(null);
  const notes = typedNotes ?? defaultNotes ?? '';
  const [preview, setPreview] = useState<CreditNotePreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'issue' | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const changed = () => {
    setPreview(null);
    setFormError(null);
  };

  function currentBody(): CreditNoteBody | null {
    if (!context) return null;
    const result = bodyOf(mode, context, amountText, quantities);
    if ('error' in result) {
      setErrors({ [result.error.field]: t(result.error.key) });
      return null;
    }
    return result.body;
  }

  async function runPreview(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const body = currentBody();
    if (!body) return;
    const check = creditNotePreviewSchema.safeParse(body);
    if (!check.success) {
      setFormError(apiMessageText(locale, check.error.issues[0]?.message));
      return;
    }
    setBusy('preview');
    const result = await previewCreditNote(invoiceId, check.data);
    setBusy(null);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      setFormError(Object.keys(fields).length === 0 ? apiMessageText(locale, result.message) : null);
      return;
    }
    setPreview(result.data.item);
  }

  async function issue() {
    setErrors({});
    setFormError(null);
    const body = currentBody();
    if (!body) return;
    const check = creditNoteSchema.safeParse({ ...body, reason, notes });
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issueItem of check.error.issues) {
        const field = String(issueItem.path[0] ?? 'form');
        if (!next[field]) next[field] = apiMessageText(locale, issueItem.message);
      }
      setErrors(next);
      return;
    }
    setBusy('issue');
    const result = await issueCreditNote(invoiceId, check.data);
    setBusy(null);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      setFormError(Object.keys(fields).length === 0 ? apiMessageText(locale, result.message) : null);
      return;
    }
    toast.success(t('issued', { number: result.data.item.invoiceNumber }));
    onIssued();
    onOpenChange(false);
  }

  const fieldError = (field: string) =>
    errors[field] ? (
      <p id={`creditnote-${field}-error`} className="text-xs text-red-700 dark:text-red-300">
        {errors[field]}
      </p>
    ) : null;

  const nothingLeft = context ? context.availableExclTax <= 0 : false;

  return (
    <BillingDialog open onOpenChange={(open) => (busy === 'issue' ? undefined : onOpenChange(open))} title={t('title', { number: invoiceNumber })} description={t('description')} className="sm:max-w-xl" testId="creditnote-dialog">
      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {translate(locale, 'billing.ui.retry')}
          </Button>
        </div>
      ) : isLoading || !context ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <form className="space-y-3" onSubmit={runPreview} noValidate>
          <p className="text-sm" data-testid="creditnote-available">
            {t('available', { amount: formatCents(locale, context.availableExclTax) })}
          </p>
          {nothingLeft ? (
            <p className="rounded-lg border bg-muted/30 p-3 text-sm">{t('nothingLeft')}</p>
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium">{t('modeLegend')}</legend>
                {(['full', 'amount', ...(context.lines.length > 0 ? (['lines'] as const) : [])] as Mode[]).map((option) => (
                  <label key={option} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                    <input
                      type="radio"
                      name="creditnote-mode"
                      value={option}
                      checked={mode === option}
                      onChange={() => {
                        setMode(option);
                        setErrors({});
                        changed();
                      }}
                      className="size-4 accent-primary"
                      data-testid={`creditnote-mode-${option}`}
                    />
                    {t(option === 'full' ? 'modeFull' : option === 'amount' ? 'modeAmount' : 'modeLines')}
                  </label>
                ))}
              </fieldset>

              {mode === 'amount' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="creditnote-amount">{t('amountLabel')}</Label>
                  <Input
                    id="creditnote-amount"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amountText}
                    onChange={(event) => {
                      setAmountText(event.target.value);
                      changed();
                    }}
                    aria-invalid={Boolean(errors.amountExclTax)}
                    aria-describedby={errors.amountExclTax ? 'creditnote-amountExclTax-error' : undefined}
                    data-testid="creditnote-amount"
                  />
                  {fieldError('amountExclTax')}
                </div>
              ) : null}

              {mode === 'lines' ? (
                <div className="max-h-64 space-y-2 overflow-auto rounded-xl border p-3" role="region" aria-label={t('linesRegion')} tabIndex={0}>
                  {context.lines.map((line) => {
                    const id = `creditnote-line-${line.workItemId}`;
                    const item = [line.number, line.description].filter(Boolean).join(' – ');
                    const field = `line-${line.workItemId}`;
                    return (
                      <div key={line.workItemId} className="space-y-1">
                        <Label htmlFor={id}>{t('lineLabel', { item })}</Label>
                        <Input
                          id={id}
                          inputMode="decimal"
                          autoComplete="off"
                          className="max-w-40"
                          value={quantities[line.workItemId] ?? ''}
                          onChange={(event) => {
                            setQuantities((current) => ({ ...current, [line.workItemId]: event.target.value }));
                            changed();
                          }}
                          aria-invalid={Boolean(errors[field])}
                          aria-describedby={errors[field] ? `creditnote-${field}-error` : `${id}-hint`}
                          data-testid={id}
                        />
                        {errors[field] ? fieldError(field) : <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t('lineHint', { quantity: formatQuantityWithUnit(locale, line.creditableQuantity, line.unit) })}</p>}
                      </div>
                    );
                  })}
                  {fieldError('lines')}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="creditnote-reason">{t('reasonLabel')}</Label>
                <Textarea
                  id="creditnote-reason"
                  rows={2}
                  maxLength={CREDIT_NOTE_REASON_MAX}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  aria-invalid={Boolean(errors.reason)}
                  aria-describedby={errors.reason ? 'creditnote-reason-error' : undefined}
                  aria-required="true"
                  data-testid="creditnote-reason"
                />
                {fieldError('reason')}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="creditnote-notes">{locale === 'fr' ? 'Notes / conditions (facultatif)' : 'Notes / conditions (optional)'}</Label>
                <Textarea
                  id="creditnote-notes"
                  rows={3}
                  maxLength={2000}
                  value={notes}
                  onChange={(event) => setTypedNotes(event.target.value)}
                  aria-invalid={Boolean(errors.notes)}
                  aria-describedby={errors.notes ? 'creditnote-notes-error' : undefined}
                  data-testid="creditnote-notes"
                />
                {fieldError('notes')}
              </div>

              {preview ? (
                <section className="space-y-1" aria-labelledby="creditnote-preview-title" data-testid="creditnote-preview">
                  <h3 id="creditnote-preview-title" className="text-sm font-semibold">
                    {t('previewTitle')}
                  </h3>
                  <TotalsBlock totals={preview.totals} vatByRate={preview.vatByRate} locale={locale} labels={{ ht: t('totalHt'), vat: (rate) => t('vat', { rate }), ttc: t('totalTtc') }} totalTestId="creditnote-preview-total" />
                </section>
              ) : (
                <p className="text-xs text-muted-foreground">{t('previewFirst')}</p>
              )}
            </>
          )}

          {formError ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="creditnote-error">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} disabled={busy === 'issue'} data-testid="creditnote-cancel">
              {t('cancel')}
            </Button>
            {nothingLeft ? null : (
              <>
                <Button type="submit" variant="secondary" className="min-h-11 sm:min-h-9" disabled={busy !== null} data-testid="creditnote-preview-button">
                  {busy === 'preview' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {t('preview')}
                </Button>
                <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy !== null || !preview} onClick={() => void issue()} data-testid="creditnote-issue">
                  {busy === 'issue' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {busy === 'issue' ? t('issuing') : t('issue')}
                </Button>
              </>
            )}
          </div>
        </form>
      )}
    </BillingDialog>
  );
}
