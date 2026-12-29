'use client';

import Link from 'next/link';
import { useState, type DragEvent, type FormEvent } from 'react';

import { ArrowLeftIcon, CheckIcon, ExternalLinkIcon, FileUpIcon, Loader2Icon, PencilIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';
import { mutate as globalMutate } from 'swr';

import { unitText } from '@/lib/units/display';
import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
import { ItemOrigin } from '@/components/purchasing/ItemOrigin';
import { OrderWarnings } from '@/components/purchasing/OrderWarnings';
import { SendHistoryPanel, sendHistoryKey } from '@/components/send/SendHistoryPanel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest, sendFormRequest } from '@/hooks/business-query';
import { usePriceRequest, useRefreshPriceRequests, type OfferProposal, type PriceRequestItem, type PriceRequestSupplier } from '@/hooks/usePriceRequests';
import { formatDay } from '@/lib/business-center/format';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { formatQuantityWithUnit, toPriceText, normalizedPriceText } from '@/lib/materials/ui-format';
import { computedOfferTotal, offerTotalMismatch } from '@/lib/purchasing/offers';
import { parseDecimalInput } from '@/lib/tenders/review-editor';
import { cn } from '@/lib/utils';

const OFFER_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic';

type OfferDraft = { unitPrices: string[]; total: string; deliveryDate: string; validUntil: string; note: string; source: 'ocr' | 'manual' };

/** A unit price keeps the decimals it was given with (0,3355 €/ml), 2 at least: rounding it would change the total. */
function unitPriceText(value: number, locale: 'en' | 'fr'): string {
  const exact = Number(value.toFixed(4));
  if (Math.abs(exact * 100 - Math.round(exact * 100)) < 1e-6) return toPriceText(exact, locale);
  return locale === 'fr' ? String(exact).replace('.', ',') : String(exact);
}

function draftFrom(request: PriceRequestItem, supplier: PriceRequestSupplier, locale: 'en' | 'fr', proposal?: OfferProposal | null): OfferDraft {
  const prices = proposal?.unitPrices ?? supplier.offer?.unitPrices ?? [];
  const total = proposal ? proposal.totalExclTax : (supplier.offer?.totalExclTax ?? null);
  return {
    unitPrices: request.items.map((_, index) => (typeof prices[index] === 'number' ? unitPriceText(prices[index] as number, locale) : '')),
    total: typeof total === 'number' ? toPriceText(total, locale) : '',
    deliveryDate: (proposal ? proposal.deliveryDate : supplier.offer?.deliveryDate) ?? '',
    validUntil: (proposal ? proposal.validUntil : supplier.offer?.validUntil) ?? '',
    note: supplier.offer?.note ?? '',
    source: proposal ? 'ocr' : (supplier.offer?.source ?? 'manual'),
  };
}

function Badge({ tone, children, testId }: { tone: 'green' | 'blue' | 'red'; children: React.ReactNode; testId?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold',
        tone === 'green' && 'bg-emerald-700 text-white',
        tone === 'blue' && 'bg-blue-600 text-white',
        tone === 'red' && 'bg-red-600 text-white',
      )}
      data-testid={testId}
    >
      {children}
    </span>
  );
}

/** BUG-06: the total typed or read is not quantity × unit price (the order is made from the unit prices). */
function TotalMismatch({ mismatch, children, testId }: { mismatch: { typed: number; computed: number }; children?: React.ReactNode; testId: string }) {
  const { locale } = useLocale();
  const money = (value: number) => `${toPriceText(value, locale === 'fr' ? 'fr' : 'en')} €`;
  return (
    <div className="space-y-1.5 rounded-md border border-amber-400 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100" role="alert" data-testid={testId}>
      <p>{translate(locale, 'purchasing.requests.totalMismatch', { typed: money(mismatch.typed), computed: money(mismatch.computed) })}</p>
      {children}
    </div>
  );
}

/** Offer form of one card (checked proposal from the PDF, or typed in after a phone call). */
function OfferForm({ request, supplier, initial, proposal, onCancel, onSaved }: { request: PriceRequestItem; supplier: PriceRequestSupplier; initial: OfferDraft; proposal: OfferProposal | null; onCancel: () => void; onSaved: (item: PriceRequestItem) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.requests.${key}`, vars);
  const [draft, setDraft] = useState<OfferDraft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const prices = draft.unitPrices.map((text) => parseDecimalInput(text, 4));
  const lang = locale === 'fr' ? 'fr' : 'en';
  const quantities = request.items.map((item) => item.quantity);
  const computed = computedOfferTotal(prices, quantities);
  const typedTotal = draft.total.trim() ? parseDecimalInput(draft.total, 4) : null;
  const mismatch = typeof typedTotal === 'number' ? offerTotalMismatch({ unitPrices: prices, totalExclTax: typedTotal }, quantities) : null;

  /**
   * Client report 27 Dec 2026 BUG-06: a new unit price recalculates the total (it kept the 9,00 € read from the file for
   * 100 m² at 9,00 €/m²). A total typed afterwards stays, with a warning when it differs.
   */
  function changePrice(index: number, value: string) {
    setDraft((current) => {
      const unitPrices = current.unitPrices.map((text, other) => (other === index ? value : text));
      const before = computedOfferTotal(current.unitPrices.map((text) => parseDecimalInput(text, 4)), quantities);
      const after = computedOfferTotal(unitPrices.map((text) => parseDecimalInput(text, 4)), quantities);
      // A price being removed: the total calculated from it goes too, a total of the supplier's own stays.
      const wasComputed = before !== null && current.total === toPriceText(before, lang);
      return { ...current, unitPrices, total: after !== null ? toPriceText(after, lang) : wasComputed ? '' : current.total };
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    prices.forEach((price, index) => {
      if (price === undefined) next[`price-${index}`] = translate(locale, 'purchasing.validation.invalidPrice');
    });
    const total = draft.total.trim() ? typedTotal : computed;
    if (total === undefined) next.total = translate(locale, 'purchasing.validation.invalidPrice');
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setSaving(true);
    const result = await sendBusinessRequest<{ item: PriceRequestItem }>(`/api/price-requests/${request._id}/suppliers/${supplier.supplierId}/offer`, 'PUT', {
      unitPrices: prices.map((price) => (typeof price === 'number' ? price : null)),
      totalExclTax: total ?? null,
      deliveryDate: draft.deliveryDate || null,
      validUntil: draft.validUntil || null,
      note: draft.note || null,
      source: draft.source,
    });
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(Object.keys(fields).length ? fields : { form: apiMessageText(locale, result.message) });
      return;
    }
    toast.success(t('offerSaved', { name: supplier.name }));
    onSaved(result.data.item);
  }

  return (
    <form className="space-y-2 rounded-lg border bg-muted/30 p-3" onSubmit={submit} noValidate data-testid={`offer-form-${supplier.supplierId}`}>
      {proposal ? (
        <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100" data-testid={`offer-proposal-note-${supplier.supplierId}`}>
          {proposal.method.length > 0 ? t('proposalCheck') : t('proposalEmpty')}
        </p>
      ) : null}
      {request.items.map((item, index) => (
        <div key={item._id} className="flex items-center gap-2">
          <Label htmlFor={`offer-${supplier.supplierId}-${index}`} className="min-w-0 flex-1 text-xs font-normal">
            <span className="block truncate">{item.description}</span>
            <span className="text-muted-foreground">{formatQuantityWithUnit(locale, item.quantity, item.unit)}</span>
          </Label>
          <Input
            id={`offer-${supplier.supplierId}-${index}`}
            className="h-9 w-28 text-right"
            inputMode="decimal"
            autoComplete="off"
            placeholder={t('unitPricePlaceholder')}
            value={draft.unitPrices[index] ?? ''}
            onChange={(event) => changePrice(index, event.target.value)}
            onBlur={(event) => setDraft((current) => ({ ...current, unitPrices: current.unitPrices.map((value, other) => (other === index ? normalizedPriceText(event.target.value, lang) : value)) }))}
            aria-invalid={Boolean(errors[`price-${index}`])}
            data-testid={`offer-price-${supplier.supplierId}-${index}`}
          />
        </div>
      ))}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={`offer-total-${supplier.supplierId}`} className="text-xs">
            {t('totalExclTax')}
          </Label>
          <Input
            id={`offer-total-${supplier.supplierId}`}
            className="h-9"
            inputMode="decimal"
            autoComplete="off"
            placeholder={computed !== null ? toPriceText(computed, lang) : ''}
            value={draft.total}
            onChange={(event) => setDraft((current) => ({ ...current, total: event.target.value }))}
            onBlur={(event) => setDraft((current) => ({ ...current, total: normalizedPriceText(event.target.value, lang) }))}
            aria-invalid={Boolean(errors.total)}
            data-testid={`offer-total-${supplier.supplierId}`}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`offer-delivery-${supplier.supplierId}`} className="text-xs">
            {t('deliveryDate')}
          </Label>
          <Input id={`offer-delivery-${supplier.supplierId}`} type="date" className="h-9" value={draft.deliveryDate} onChange={(event) => setDraft((current) => ({ ...current, deliveryDate: event.target.value }))} data-testid={`offer-delivery-${supplier.supplierId}`} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`offer-valid-${supplier.supplierId}`} className="text-xs">
            {t('validUntil')}
          </Label>
          <Input id={`offer-valid-${supplier.supplierId}`} type="date" className="h-9" value={draft.validUntil} onChange={(event) => setDraft((current) => ({ ...current, validUntil: event.target.value }))} data-testid={`offer-valid-${supplier.supplierId}`} />
        </div>
      </div>
      {mismatch ? (
        <TotalMismatch mismatch={mismatch} testId={`offer-total-mismatch-${supplier.supplierId}`}>
          <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDraft((current) => ({ ...current, total: toPriceText(mismatch.computed, lang) }))} data-testid={`offer-total-use-computed-${supplier.supplierId}`}>
            {t('useComputedTotal')}
          </Button>
        </TotalMismatch>
      ) : null}
      <div className="space-y-1">
        <Label htmlFor={`offer-note-${supplier.supplierId}`} className="text-xs">
          {t('note')}
        </Label>
        <Textarea id={`offer-note-${supplier.supplierId}`} rows={2} maxLength={1000} value={draft.note} onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))} />
      </div>
      {Object.values(errors).length > 0 ? (
        <p className="text-xs text-red-700 dark:text-red-300" role="alert">
          {errors.form ?? Object.values(errors)[0]}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={saving}>
          {t('cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={saving} data-testid={`offer-save-${supplier.supplierId}`}>
          {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <CheckIcon className="size-4" aria-hidden />}
          {t('validateOffer')}
        </Button>
      </div>
    </form>
  );
}

function SupplierCard({
  locale,
  request,
  supplier,
  withPrices,
  canEdit,
  canAccept,
  onChanged,
  onAccept,
  onDecline,
  onDeclineEmail,
}: {
  locale: TranslationLocale;
  request: PriceRequestItem;
  supplier: PriceRequestSupplier;
  withPrices: boolean;
  canEdit: boolean;
  canAccept: boolean;
  onChanged: (item: PriceRequestItem) => void;
  onAccept: () => void;
  onDecline: () => void;
  onDeclineEmail: () => void;
}) {
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.requests.${key}`, vars);
  const [editing, setEditing] = useState<{ proposal: OfferProposal | null } | null>(null);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const open = request.status === 'sent' && (supplier.status === 'sent' || supplier.status === 'answered');
  const total = supplier.badges.total ?? supplier.offer?.totalExclTax ?? null;
  const mismatch = withPrices ? offerTotalMismatch(supplier.offer, request.items.map((item) => item.quantity)) : null;

  async function readFile(file: File | null | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    setReading(true);
    const result = await sendFormRequest<{ proposal: OfferProposal; item: PriceRequestItem }>(`/api/price-requests/${request._id}/suppliers/${supplier.supplierId}/offer/read`, form);
    setReading(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    onChanged(result.data.item);
    setEditing({ proposal: result.data.proposal });
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    if (!open || !canEdit || !withPrices) return;
    void readFile(event.dataTransfer.files?.[0]);
  }

  return (
    <article
      className={cn(
        'flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm',
        supplier.status === 'accepted' && 'border-emerald-600 ring-2 ring-emerald-600/30',
        supplier.status === 'declined' && 'opacity-60',
        dragOver && 'border-primary ring-2 ring-primary/30',
      )}
      onDragOver={(event) => {
        if (open && canEdit && withPrices) {
          event.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      aria-labelledby={`card-title-${supplier.supplierId}`}
      data-testid={`offer-card-${supplier.supplierId}`}
    >
      <header className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h3 id={`card-title-${supplier.supplierId}`} className="min-w-0 truncate text-base font-semibold">
            {supplier.name}
          </h3>
          <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs" data-testid={`offer-status-${supplier.supplierId}`}>
            {t(`supplierStatus.${supplier.status}`)}
          </span>
        </div>
        {supplier.email ? <p className="truncate text-xs text-muted-foreground">{supplier.email}</p> : null}
        <div className="flex min-h-6 flex-wrap gap-1.5" data-testid={`offer-badges-${supplier.supplierId}`}>
          {supplier.badges.fastest ? (
            <Badge tone="green" testId={`badge-fastest-${supplier.supplierId}`}>
              {t('badgeFastest')}
            </Badge>
          ) : null}
          {supplier.badges.cheapest ? (
            <Badge tone="blue" testId={`badge-cheapest-${supplier.supplierId}`}>
              {t('badgeCheapest')}
            </Badge>
          ) : null}
          {supplier.badges.tooLate ? (
            <Badge tone="red" testId={`badge-too-late-${supplier.supplierId}`}>
              {t('badgeTooLate')}
            </Badge>
          ) : null}
        </div>
      </header>

      {supplier.offer ? (
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-xs text-muted-foreground">{t('totalExclTax')}</dt>
            <dd className="text-2xl font-bold tabular-nums" data-testid={`offer-total-value-${supplier.supplierId}`}>
              {withPrices ? <MoneyOrHidden euros={total} fallback="–" /> : '•••'}
            </dd>
            {withPrices && !supplier.badges.complete ? <p className="text-xs text-amber-800 dark:text-amber-200">{t('incomplete')}</p> : null}
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('deliveryDate')}</dt>
            <dd className={cn('text-2xl font-bold tabular-nums', supplier.badges.tooLate && 'text-red-700 dark:text-red-300')} data-testid={`offer-delivery-value-${supplier.supplierId}`}>
              {supplier.offer.deliveryDate ? formatDay(locale, supplier.offer.deliveryDate) : '–'}
            </dd>
            {supplier.offer.leadDays !== null ? <p className="text-xs text-muted-foreground">{t('leadDays', { days: supplier.offer.leadDays })}</p> : null}
          </div>
          {withPrices && supplier.offer.unitPrices ? (
            <div className="col-span-2">
              <dt className="sr-only">{t('unitPrices')}</dt>
              <dd>
                <ul className="space-y-0.5 text-xs">
                  {request.items.map((item, index) => (
                    <li key={item._id} className="flex justify-between gap-2">
                      <span className="truncate">{item.description}</span>
                      <span className="tabular-nums whitespace-nowrap">
                        {typeof supplier.offer?.unitPrices?.[index] === 'number' ? (
                          <>
                            <MoneyOrHidden euros={supplier.offer.unitPrices[index] as number} /> / {unitText(item.unit) || translate(locale, 'purchasing.requests.unitShort')}
                          </>
                        ) : (
                          t('notQuoted')
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          ) : null}
          {mismatch ? (
            <div className="col-span-2">
              <TotalMismatch mismatch={mismatch} testId={`offer-card-mismatch-${supplier.supplierId}`} />
            </div>
          ) : null}
          {supplier.offer.validUntil ? (
            <div className="col-span-2 text-xs text-muted-foreground">{t('validUntilValue', { date: formatDay(locale, supplier.offer.validUntil) })}</div>
          ) : null}
          {supplier.offer.note ? <p className="col-span-2 text-xs whitespace-pre-line">{supplier.offer.note}</p> : null}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t(supplier.status === 'sent' && request.status === 'sent' ? 'waiting' : 'noOfferReceived')}</p>
      )}

      {/* Client report 24 Dec 2026 P2-27: a refused card says whether the supplier was told. */}
      {supplier.status === 'declined' ? (
        <div className="space-y-2 text-xs" data-testid={`offer-decline-state-${supplier.supplierId}`}>
          <p className={supplier.declineEmailSentAt ? 'text-muted-foreground' : 'text-amber-800 dark:text-amber-200'}>
            {supplier.declineEmailSentAt ? t('declineEmailSent', { date: formatDay(locale, supplier.declineEmailSentAt) }) : t('declineEmailNotSent')}
          </p>
          {!supplier.declineEmailSentAt && canEdit && supplier.email ? (
            <Button type="button" variant="outline" size="sm" onClick={onDeclineEmail} data-testid={`offer-decline-email-send-${supplier.supplierId}`}>
              {t('sendDeclineNow')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {supplier.offerFile ? (
        <a href={supplier.offerFile.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2" data-testid={`offer-file-${supplier.supplierId}`}>
          <ExternalLinkIcon className="size-3" aria-hidden />
          {supplier.offerFile.name}
        </a>
      ) : null}
      {supplier.purchaseOrder ? (
        <Link href={`/purchase-orders/${supplier.purchaseOrder._id}`} className="text-sm font-medium underline underline-offset-2" data-testid={`offer-po-${supplier.supplierId}`}>
          {t('orderLink', { number: supplier.purchaseOrder.number })}
        </Link>
      ) : null}

      {editing ? (
        <OfferForm
          request={request}
          supplier={supplier}
          initial={draftFrom(request, supplier, lang, editing.proposal)}
          proposal={editing.proposal}
          onCancel={() => setEditing(null)}
          onSaved={(item) => {
            setEditing(null);
            onChanged(item);
          }}
        />
      ) : open && canEdit && withPrices ? (
        <div className="space-y-2">
          <label
            htmlFor={`offer-file-input-${supplier.supplierId}`}
            className="flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground hover:bg-muted/40"
          >
            {reading ? <Loader2Icon className="size-5 animate-spin" aria-hidden /> : <FileUpIcon className="size-5" aria-hidden />}
            <span>{reading ? t('reading') : t('dropOffer')}</span>
          </label>
          <input
            id={`offer-file-input-${supplier.supplierId}`}
            type="file"
            accept={OFFER_ACCEPT}
            className="sr-only"
            disabled={reading}
            onChange={(event) => {
              void readFile(event.target.files?.[0]);
              event.target.value = '';
            }}
            data-testid={`offer-file-input-${supplier.supplierId}`}
          />
          <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setEditing({ proposal: null })} data-testid={`offer-manual-${supplier.supplierId}`}>
            <PencilIcon className="size-4" aria-hidden />
            {supplier.offer ? t('editOffer') : t('manualOffer')}
          </Button>
        </div>
      ) : null}

      {open && (canAccept || canEdit) && !editing ? (
        <div className="mt-auto grid grid-cols-2 gap-2 border-t pt-3">
          {canEdit ? (
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onDecline} data-testid={`offer-decline-${supplier.supplierId}`}>
              <XIcon className="size-4" aria-hidden />
              {t('decline')}
            </Button>
          ) : (
            <span />
          )}
          {canAccept ? (
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={!supplier.offer} onClick={onAccept} data-testid={`offer-accept-${supplier.supplierId}`}>
              <CheckIcon className="size-4" aria-hidden />
              {t('accept')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/**
 * Client spec 21 Dec 2026 §5.3: one price request — the articles, « Besoin pour le », then one card per supplier side by
 * side (price and delivery date large, badges « Le plus rapide » / « Le moins cher » / « Trop tard »), drop the offer
 * PDF on a card (read → check → validate) or type it in, Accept (order + e-mail; refusals to the others ticked by
 * default) / Refuse. The CRM never chooses.
 */
export function PriceRequestDetail({ id, canEdit, canAccept }: { id: string; canEdit: boolean; canAccept: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.requests.${key}`, vars);
  const { request, withPrices, delivery, isLoading, error, mutate } = usePriceRequest(id);
  const refreshAll = useRefreshPriceRequests();
  const [accepting, setAccepting] = useState<PriceRequestSupplier | null>(null);
  const [declining, setDeclining] = useState<PriceRequestSupplier | null>(null);
  const [declineOthers, setDeclineOthers] = useState(true);
  const [sendDeclineEmail, setSendDeclineEmail] = useState(true);
  const [target, setTarget] = useState<'depot' | 'project'>('project');
  const [busy, setBusy] = useState(false);

  const apply = (item: PriceRequestItem) => {
    void mutate({ item, withPrices, delivery }, { revalidate: item.status === 'sent' });
    void refreshAll();
    // The refusal e-mails just sent belong in « Envois ».
    void globalMutate(sendHistoryKey('price_request', item._id));
  };

  if (error) {
    return (
      <div className="space-y-3">
        <ErrorMessage message={error.status === 404 ? t('notFound') : t('loadFailed')} />
        <Button asChild variant="outline" size="sm">
          <Link href="/purchase-orders/price-requests">{t('backToList')}</Link>
        </Button>
      </div>
    );
  }
  if (isLoading || !request) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')}>
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }

  async function accept() {
    if (!accepting || !request) return;
    setBusy(true);
    const result = await sendBusinessRequest<{ item: PriceRequestItem; purchaseOrderId: string; declined: number; orderEmailFailed: boolean; declineEmailsFailed: string[] }>(`/api/price-requests/${request._id}/suppliers/${accepting.supplierId}/accept`, 'POST', {
      declineOthers,
      deliveryTarget: request.project ? target : 'depot',
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      void mutate();
      return;
    }
    const { declined, orderEmailFailed, declineEmailsFailed } = result.data;
    if (orderEmailFailed) toast.warning(t('acceptedNotSent', { name: accepting.name }));
    else toast.success(t('accepted', { name: accepting.name, declined }));
    if (declineEmailsFailed.length) toast.warning(t('declineEmailsFailed', { names: declineEmailsFailed.join(', ') }));
    setAccepting(null);
    apply(result.data.item);
  }

  async function postDecline(supplier: PriceRequestSupplier, sendEmail: boolean): Promise<boolean> {
    if (!request) return false;
    const result = await sendBusinessRequest<{ item: PriceRequestItem; emailFailed: boolean }>(`/api/price-requests/${request._id}/suppliers/${supplier.supplierId}/decline`, 'POST', { sendEmail });
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      void mutate();
      return false;
    }
    if (result.data.emailFailed) toast.warning(t('declineEmailsFailed', { names: supplier.name }));
    else toast.success(t(supplier.status === 'declined' ? 'declineEmailDone' : 'declined', { name: supplier.name }));
    apply(result.data.item);
    return true;
  }

  async function decline() {
    if (!declining || !request) return;
    setBusy(true);
    if (!(await postDecline(declining, sendDeclineEmail))) return;
    setDeclining(null);
  }

  // P2-22: everything the order will carry, before it leaves.
  const place = delivery ? (request.project && target === 'project' ? delivery.project : delivery.depot) : null;
  const offered = accepting?.offer?.unitPrices;
  const orderedItems = request.items.filter((_, index) => typeof offered?.[index] === 'number');
  const orderTotal = offered ? computedOfferTotal(offered.filter((price) => typeof price === 'number'), orderedItems.map((item) => item.quantity)) : null;
  const acceptedMismatch = withPrices ? offerTotalMismatch(accepting?.offer, request.items.map((item) => item.quantity)) : null;
  const orderDate = accepting?.offer?.deliveryDate ?? request.neededBy;
  const others = accepting ? request.suppliers.filter((entry) => entry.supplierId !== accepting.supplierId && (entry.status === 'sent' || entry.status === 'answered')) : [];

  return (
    <div className="space-y-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-11 sm:min-h-8">
        <Link href="/purchase-orders/price-requests">
          <ArrowLeftIcon className="size-4" aria-hidden />
          {t('backToList')}
        </Link>
      </Button>
      <header className="space-y-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight" data-testid="price-request-number">
              {t('detailTitle', { number: request.number })}
            </h1>
            <p className="text-sm text-muted-foreground">{request.createdBy ? t('createdBy', { name: request.createdBy.name }) : null}</p>
          </div>
          <span className="rounded-full border px-3 py-1 text-sm font-medium" data-testid="price-request-status">
            {request.status === 'sent' ? t('statusSent', { answered: request.answered, total: request.suppliers.length }) : t(`status.${request.status}`)}
          </span>
        </div>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">{t('neededBy')}</dt>
            <dd className="font-semibold" data-testid="price-request-needed-by-value">
              {request.neededBy ? formatDay(locale, request.neededBy) : t('notSet')}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">{t('project')}</dt>
            <dd>{request.project ? `${request.project.number} ${request.project.name}`.trim() : t('noProject')}</dd>
          </div>
        </dl>
        <ol className="space-y-1 text-sm" aria-label={t('items')}>
          {request.items.map((item, index) => (
            <li key={item._id}>
              <span className="text-muted-foreground">{index + 1}. </span>
              {item.description} — <span className="font-semibold">{formatQuantityWithUnit(locale, item.quantity, item.unit)}</span>{' '}
              <ItemOrigin catalogue={Boolean(item.materialId || item.supplierItemId || item.fromCatalogue)} locale={locale} testId={`price-request-origin-${index}`} />
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted-foreground">{t('neverChooses')}</p>
      </header>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="offer-cards">
        {request.suppliers.map((supplier) => (
          <SupplierCard
            key={supplier.supplierId}
            locale={locale}
            request={request}
            supplier={supplier}
            withPrices={withPrices}
            canEdit={canEdit}
            canAccept={canAccept}
            onChanged={apply}
            onAccept={() => {
              setDeclineOthers(true);
              setTarget(request.project ? 'project' : 'depot');
              setAccepting(supplier);
            }}
            onDecline={() => {
              setSendDeclineEmail(true);
              setDeclining(supplier);
            }}
            onDeclineEmail={() => void postDecline(supplier, true)}
          />
        ))}
      </div>

      <SendHistoryPanel docType="price_request" docId={request._id} />

      <Dialog open={Boolean(accepting)} onOpenChange={(open) => (open ? null : setAccepting(null))}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" data-testid="offer-accept-dialog">
          <DialogHeader>
            <DialogTitle>{t('acceptTitle', { name: accepting?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('acceptDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {request.project ? (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">{translate(locale, 'purchasing.delivery.deliverTo')}</legend>
                <div className="grid grid-cols-2 gap-2">
                  {(['depot', 'project'] as const).map((value) => (
                    <label key={value} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm', target === value && 'border-primary bg-primary/5 font-medium')}>
                      <input type="radio" name="offer-accept-target" value={value} checked={target === value} onChange={() => setTarget(value)} data-testid={`offer-accept-target-${value}`} />
                      {translate(locale, value === 'depot' ? 'purchasing.delivery.depot' : 'purchasing.delivery.site')}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {accepting ? (
              <dl className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm" data-testid="offer-accept-recap">
                <div>
                  <dt className="text-xs text-muted-foreground">{t('items')}</dt>
                  <dd>
                    <ul className="space-y-0.5">
                      {orderedItems.map((item) => (
                        <li key={item._id} className="flex justify-between gap-3">
                          <span className="min-w-0 break-words">{item.description}</span>
                          <span className="font-medium whitespace-nowrap">{formatQuantityWithUnit(locale, item.quantity, item.unit)}</span>
                        </li>
                      ))}
                    </ul>
                    {orderedItems.length < request.items.length ? <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">{t('recapNotQuoted', { count: request.items.length - orderedItems.length })}</p> : null}
                  </dd>
                </div>
                {withPrices ? (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t('recapTotal')}</dt>
                    <dd className="font-semibold" data-testid="offer-accept-total">
                      <MoneyOrHidden euros={orderTotal} fallback="–" />
                    </dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{t('deliveryDate')}</dt>
                  <dd className="font-medium">{orderDate ? formatDay(locale, orderDate) : t('notSet')}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t('recapAddress')}</dt>
                  <dd className="whitespace-pre-line" data-testid="offer-accept-address">
                    {place?.address || t('notSet')}
                    {place?.contact ? <span className="block text-xs text-muted-foreground">{[place.contact.name, place.contact.phone].filter(Boolean).join(' · ')}</span> : null}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t('recapRecipient')}</dt>
                  <dd className="break-all" data-testid="offer-accept-recipient">
                    {accepting.email || t('notSet')}
                  </dd>
                </div>
              </dl>
            ) : null}
            {acceptedMismatch ? <TotalMismatch mismatch={acceptedMismatch} testId="offer-accept-mismatch" /> : null}
            {accepting && place ? <OrderWarnings address={place.address} contact={place.contact} toSite={Boolean(request.project) && target === 'project'} overOrders={target === 'project' ? (delivery?.overOrders ?? []) : []} /> : null}
            {others.length > 0 ? (
              <div className="flex items-start gap-2">
                <Checkbox id="offer-decline-others" checked={declineOthers} onCheckedChange={(value) => setDeclineOthers(value === true)} data-testid="offer-decline-others" />
                <Label htmlFor="offer-decline-others" className="font-normal">
                  {t('declineOthers')}
                  <span className="block text-xs text-muted-foreground">{others.map((entry) => (entry.email ? `${entry.name} (${entry.email})` : entry.name)).join(', ')}</span>
                </Label>
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAccepting(null)} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button type="button" onClick={() => void accept()} disabled={busy} data-testid="offer-accept-confirm">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <CheckIcon className="size-4" aria-hidden />}
              {t('acceptConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(declining)} onOpenChange={(open) => (open ? null : setDeclining(null))}>
        <DialogContent className="sm:max-w-md" data-testid="offer-decline-dialog">
          <DialogHeader>
            <DialogTitle>{t('declineTitle', { name: declining?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('declineDescription')}</DialogDescription>
          </DialogHeader>
          <div className="flex items-start gap-2">
            <Checkbox id="offer-decline-email" checked={sendDeclineEmail} onCheckedChange={(value) => setSendDeclineEmail(value === true)} data-testid="offer-decline-email" />
            <Label htmlFor="offer-decline-email" className="font-normal">
              {t('sendDeclineEmail')}
            </Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeclining(null)} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void decline()} disabled={busy} data-testid="offer-decline-confirm">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <XIcon className="size-4" aria-hidden />}
              {t('declineConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** « Envoyée (x/N réponses) » while open, else the status word (list page). */
export function priceRequestStatusText(locale: TranslationLocale, request: PriceRequestItem): string {
  return request.status === 'sent'
    ? translate(locale, 'purchasing.requests.statusSent', { answered: request.answered, total: request.suppliers.length })
    : translate(locale, `purchasing.requests.status.${request.status}`);
}
