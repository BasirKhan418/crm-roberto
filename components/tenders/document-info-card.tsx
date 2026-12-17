'use client';

/**
 * Test report v3 (I14): "Informations trouvées dans le document". What the tender says about the work (subject,
 * maître d'ouvrage, site address, validity, payment, dates, other conditions), shown above the lines with where
 * each value goes in the quote. These rows are hidden from the lines; they fill the quote's fields instead.
 */
import { AlertTriangleIcon, CheckCircle2Icon, ChevronDownIcon } from 'lucide-react';

import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { hasDocumentInfo, sameClientName, type TenderDocumentInfo } from '@/lib/tenders/document-info';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

function Field({ label, value, target, warning, testId }: { label: string; value: string; target: string; warning?: string | null; testId: string }) {
  return (
    <div className={cn('flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2', warning ? 'border-amber-300 bg-amber-50/60 dark:bg-amber-950/30' : 'bg-background')} data-testid={testId}>
      {warning ? <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden /> : <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
        <p className="truncate text-sm font-semibold" title={value}>
          {value}
        </p>
        {warning ? <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-200">{warning}</p> : null}
      </div>
      <span className="hidden shrink-0 pt-4 text-[11px] text-sky-700 sm:inline dark:text-sky-300">→ {target}</span>
    </div>
  );
}

export function DocumentInfoCard({ info, locale, clientName }: { info: TenderDocumentInfo | null | undefined; locale: Locale; clientName?: string | null }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenderInfo.${key}`, vars);
  if (!info || !hasDocumentInfo(info)) return null;
  const clientWarning = info.clientName && clientName && !sameClientName(info.clientName, clientName) ? t('clientMismatch', { name: info.clientName }) : null;
  const dates = [info.plannedStart, info.plannedEnd].filter(Boolean).map((value) => formatDay(locale, String(value)));
  const payment = info.paymentSchedule.length > 0 ? info.paymentSchedule.map((step) => `${step.percent} %`).join(' / ') : info.paymentTerms;

  return (
    <details open className="group rounded-xl border bg-card" data-testid="tender-document-info">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3">
        <span>
          <span className="block font-heading text-sm font-semibold">{t('title')}</span>
          <span className="block text-xs text-muted-foreground">{t('subtitle')}</span>
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-2 px-4 pb-4 sm:grid-cols-2 xl:grid-cols-3">
        {info.subject ? <Field label={t('subject')} value={info.subject} target={t('subjectTarget')} testId="tender-info-subject" /> : null}
        {info.clientName ? <Field label={t('client')} value={info.clientName} target={t('clientTarget')} warning={clientWarning} testId="tender-info-client" /> : null}
        {/* Client report 17 Dec 2026 B3/B4: the syndic is shown apart from the owner. */}
        {info.syndicName ? <Field label={t('syndic')} value={info.syndicName} target={t('syndicTarget')} testId="tender-info-syndic" /> : null}
        {info.siteAddress ? <Field label={t('siteAddress')} value={info.siteAddress} target={t('siteAddressTarget')} testId="tender-info-address" /> : null}
        {info.validityDays ? <Field label={t('validity')} value={t('validityValue', { days: info.validityDays })} target={t('validityTarget')} testId="tender-info-validity" /> : null}
        {payment ? (
          <Field
            label={t('payment')}
            value={payment}
            target={info.paymentSchedule.length > 0 ? t('paymentTarget', { count: info.paymentSchedule.length }) : t('paymentTermsTarget')}
            testId="tender-info-payment"
          />
        ) : null}
        {dates.length > 0 ? <Field label={t('dates')} value={dates.join(' → ')} target={t('datesTarget')} testId="tender-info-dates" /> : null}
        {info.notes.length > 0 ? <Field label={t('notes')} value={info.notes.join(' · ')} target={t('notesTarget')} testId="tender-info-notes" /> : null}
      </div>
    </details>
  );
}
