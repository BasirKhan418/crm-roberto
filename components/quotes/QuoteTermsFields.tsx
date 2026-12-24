'use client';

/**
 * Test report v3 (I14, I22, I23, C6): the terms of the work on the quote form. Building trades get the site
 * address, the planned dates and the retention; every trade gets the bill-to and the payment schedule.
 */
import { PlusIcon, Trash2Icon } from 'lucide-react';

import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatPercentNumber } from '@/lib/i18n/number-format';
import { translate } from '@/lib/i18n/messages';
import { PAYMENT_STEP_TYPES, PAYMENT_STEPS_MAX, QUOTE_RETENTION_ADVISED_MAX, paymentStepTypeOfLabel, scheduleTotal, type PaymentStepType, type QuoteTermsState } from '@/lib/quotes/terms';
import { parseLocaleDecimal } from '@/lib/i18n/number-format';
import { cn } from '@/lib/utils';
import { noAutofill } from '@/lib/no-autofill';

type Locale = 'en' | 'fr';

export function QuoteSiteFields({
  value,
  onChange,
  errors,
  locale,
}: {
  value: QuoteTermsState;
  onChange: (next: QuoteTermsState) => void;
  errors: Record<string, string>;
  locale: Locale;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `quoteTerms.${key}`, vars);
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-1.5">
        <Label htmlFor="quote-site-address">{t('siteAddress')}</Label>
        <Input
          id="quote-site-address"
          {...noAutofill('quote-site-address')}
          value={value.siteAddress}
          maxLength={300}
          placeholder={t('siteAddressPlaceholder')}
          onChange={(event) => onChange({ ...value, siteAddress: event.target.value })}
          aria-invalid={Boolean(errors.siteAddress)}
          data-testid="quote-site-address"
        />
        {errors.siteAddress ? <p className="text-xs text-destructive">{translate(locale, errors.siteAddress)}</p> : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="quote-planned-start">{t('plannedStart')}</Label>
        <Input id="quote-planned-start" type="date" value={value.plannedStartDate} onChange={(event) => onChange({ ...value, plannedStartDate: event.target.value })} data-testid="quote-planned-start" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="quote-planned-end">{t('plannedEnd')}</Label>
        <Input
          id="quote-planned-end"
          type="date"
          value={value.plannedEndDate}
          min={value.plannedStartDate || undefined}
          onChange={(event) => onChange({ ...value, plannedEndDate: event.target.value })}
          aria-invalid={Boolean(errors.plannedEndDate)}
          data-testid="quote-planned-end"
        />
        {errors.plannedEndDate ? <p className="text-xs text-destructive">{translate(locale, errors.plannedEndDate)}</p> : null}
      </div>
      {/* Client list 23 Dec 2026 §2: printed on the PDF. */}
      <div className="space-y-1.5">
        <Label htmlFor="quote-tender-reference">{t('tenderReference')}</Label>
        <Input id="quote-tender-reference" {...noAutofill('quote-tender-reference')} value={value.tenderReference} maxLength={120} onChange={(event) => onChange({ ...value, tenderReference: event.target.value })} data-testid="quote-tender-reference" />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="quote-tender-lot">{t('tenderLot')}</Label>
        <Input id="quote-tender-lot" {...noAutofill('quote-tender-lot')} value={value.tenderLot} maxLength={120} onChange={(event) => onChange({ ...value, tenderLot: event.target.value })} data-testid="quote-tender-lot" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="quote-lead-time">{t('leadTime')}</Label>
        <Input id="quote-lead-time" {...noAutofill('quote-lead-time')} value={value.leadTime} maxLength={300} placeholder={t('leadTimePlaceholder')} onChange={(event) => onChange({ ...value, leadTime: event.target.value })} data-testid="quote-lead-time" />
      </div>
    </div>
  );
}

export function QuoteBillToField({ value, onChange, locale }: { value: QuoteTermsState; onChange: (next: QuoteTermsState) => void; locale: Locale }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="quote-bill-to-input">{translate(locale, 'quoteTerms.billTo')}</Label>
      <ClientPicker inputId="quote-bill-to-input" value={value.billToClientId} onChange={(id) => onChange({ ...value, billToClientId: id })} onClientSelected={() => undefined} compact />
      <p className="text-xs text-muted-foreground">{value.billToClientId ? translate(locale, 'quoteTerms.billToHint') : translate(locale, 'quoteTerms.billToSame')}</p>
    </div>
  );
}

export function QuotePaymentFields({
  value,
  onChange,
  errors,
  locale,
  retention,
}: {
  value: QuoteTermsState;
  onChange: (next: QuoteTermsState) => void;
  errors: Record<string, string>;
  locale: Locale;
  /** Building trades: retention percent and duration. */
  retention: boolean;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `quoteTerms.${key}`, vars);
  const total = scheduleTotal(value);
  const setStep = (index: number, patch: Partial<{ label: string; percent: string; type: PaymentStepType }>) =>
    onChange({ ...value, paymentSchedule: value.paymentSchedule.map((step, position) => (position === index ? { ...step, ...patch } : step)) });

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" data-testid="quote-payment-schedule-editor">
        <legend className="text-sm font-medium">{t('paymentSchedule')}</legend>
        <p className="text-xs text-muted-foreground">{t('paymentScheduleHint')}</p>
        {value.paymentSchedule.map((step, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_6rem_2.25rem] items-center gap-2 sm:grid-cols-[8.5rem_minmax(0,1fr)_6rem_2.25rem]">
            {/* Client spec 21 Dec 2026 §4.1: the step's type is kept on the project schedule (not everything « Acompte »). */}
            <select
              aria-label={t('stepType', { n: index + 1 })}
              className="col-span-3 h-9 rounded-md border border-input bg-background px-2 text-sm sm:col-span-1"
              value={step.type ?? paymentStepTypeOfLabel(step.label)}
              onChange={(event) => setStep(index, { type: event.target.value as PaymentStepType })}
              data-testid={`quote-payment-step-type-${index}`}
            >
              {PAYMENT_STEP_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`stepTypes.${type}`)}
                </option>
              ))}
            </select>
            <Input
              aria-label={t('stepLabel', { n: index + 1 })}
              value={step.label}
              maxLength={80}
              placeholder={t('stepLabelPlaceholder')}
              onChange={(event) => {
                // A name that says its type (« Solde à la réception », « Situation n° 2 ») sets it; the select can still change it.
                const label = event.target.value;
                const guessed = paymentStepTypeOfLabel(label);
                setStep(index, guessed !== 'advance' && guessed !== paymentStepTypeOfLabel(step.label) ? { label, type: guessed } : { label });
              }}
            />
            <div className="relative">
              <Input
                aria-label={t('stepPercent', { n: index + 1 })}
                inputMode="decimal"
                value={step.percent}
                onChange={(event) => setStep(index, { percent: event.target.value })}
                className="pr-7 text-right"
              />
              <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground">%</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9"
              aria-label={t('removeStep', { n: index + 1 })}
              onClick={() => onChange({ ...value, paymentSchedule: value.paymentSchedule.filter((_, position) => position !== index) })}
            >
              <Trash2Icon className="size-4" aria-hidden />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={value.paymentSchedule.length >= PAYMENT_STEPS_MAX}
            onClick={() => onChange({ ...value, paymentSchedule: [...value.paymentSchedule, { label: '', percent: '', type: value.paymentSchedule.length === 0 ? 'advance' : 'progress' }] })}
            data-testid="quote-add-payment-step"
          >
            <PlusIcon className="size-4" aria-hidden />
            {t('addStep')}
          </Button>
          {value.paymentSchedule.length > 0 ? (
            <span className={cn('text-xs font-medium', Math.abs(total - 100) > 0.01 ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300')}>
              {t('scheduleTotal', { total: formatPercentNumber(locale, total, 2) })}
            </span>
          ) : null}
        </div>
        {errors.paymentSchedule ? <p className="text-xs text-destructive">{translate(locale, errors.paymentSchedule)}</p> : null}
      </fieldset>

      {retention ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('retention')}</legend>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="quote-retention-percent" className="text-xs">{t('retentionPercent')}</Label>
              <Input
                id="quote-retention-percent"
                inputMode="decimal"
                placeholder="0"
                value={value.retentionPercent}
                onChange={(event) => onChange({ ...value, retentionPercent: event.target.value })}
                aria-invalid={Boolean(errors.retentionPercent)}
                data-testid="quote-retention-percent"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quote-retention-months" className="text-xs">{t('retentionMonths')}</Label>
              <Input
                id="quote-retention-months"
                type="number"
                min={0}
                max={600}
                value={value.retentionMonths}
                onChange={(event) => onChange({ ...value, retentionMonths: event.target.value })}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('retentionHint')}</p>
          {(parseLocaleDecimal(value.retentionPercent || '0') ?? 0) > QUOTE_RETENTION_ADVISED_MAX ? (
            <p className="text-xs text-amber-800 dark:text-amber-200" role="note" data-testid="quote-retention-advice">
              {t('retentionAboveAdvised', { max: QUOTE_RETENTION_ADVISED_MAX })}
            </p>
          ) : null}
          {errors.retentionPercent ? <p className="text-xs text-destructive">{translate(locale, errors.retentionPercent)}</p> : null}
          {errors.retentionMonths ? <p className="text-xs text-destructive">{translate(locale, errors.retentionMonths)}</p> : null}
        </fieldset>
      ) : null}
    </div>
  );
}

/** Client report 17 Dec 2026 B3/B4: « Remise globale % » of the quote, applied after the line discounts. */
export function QuoteGlobalDiscountField({
  value,
  onChange,
  errors,
  locale,
}: {
  value: QuoteTermsState;
  onChange: (next: QuoteTermsState) => void;
  errors: Record<string, string>;
  locale: Locale;
}) {
  const t = (key: string) => translate(locale, `quoteTerms.${key}`);
  return (
    <div className="space-y-1.5 rounded-xl border border-border/70 bg-card p-3">
      <Label htmlFor="quote-global-discount" className="text-sm">{t('globalDiscount')}</Label>
      <div className="relative">
        <Input
          id="quote-global-discount"
          inputMode="decimal"
          placeholder="0"
          value={value.globalDiscountPercent}
          onChange={(event) => onChange({ ...value, globalDiscountPercent: event.target.value })}
          aria-invalid={Boolean(errors.globalDiscountPercent)}
          className="pr-7 text-right"
          data-testid="quote-global-discount-percent"
        />
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground">%</span>
      </div>
      <p className="text-xs text-muted-foreground">{t('globalDiscountHint')}</p>
      {errors.globalDiscountPercent ? <p className="text-xs text-destructive">{translate(locale, errors.globalDiscountPercent)}</p> : null}
    </div>
  );
}
