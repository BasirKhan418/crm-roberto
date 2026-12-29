'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';

import { AlertTriangleIcon, ArrowLeftIcon, CheckCheckIcon, CheckCircle2Icon, Loader2Icon, Redo2Icon, SendIcon, Undo2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { DocumentInfoCard } from '@/components/tenders/document-info-card';
import { OriginalViewer } from '@/components/tenders/original-viewer';
import { RowsEditor } from '@/components/tenders/rows-editor';
import { TenderSenderCard } from '@/components/tenders/SenderFields';
import { DeletedLinesNotice, LineDeletionToolbar, LotDeletionDialog, useLineDeletion } from '@/components/tenders/LineDeletion';
import { useSentOfferConfirm } from '@/components/tenders/SentOfferConfirm';
import { TenderStatusBadge } from '@/components/tenders/TenderStatusBadge';
import { TenderSteps } from '@/components/tenders/TenderSteps';
import { ValidateDialog, type ValidateValues } from '@/components/tenders/validate-dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { UnitDatalist } from '@/components/ui/unit-datalist';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { useRecord } from '@/hooks/useRecordOptions';
import type { TenderDetail } from '@/hooks/useTender';
import { formatCents } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';
import { cleanSubject, documentVatRate } from '@/lib/tenders/document-info';
import {
  createHistory,
  editorCounts,
  importedTotals,
  mergeServerRows,
  missingQuantityRowIds,
  pushHistory,
  redo,
  rowIdOfFieldPath,
  toRowEdits,
  uncheckedRowIds,
  undo,
  type EditorRow,
  type History,
} from '@/lib/tenders/review-editor';
import type { PricingRow } from '@/lib/tenders/pricing';
import { offerKey } from '@/lib/tenders/sent-offer';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
const AUTOSAVE_MS = 1500;

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}

type JsonBody = Record<string, unknown> & { message?: string; errors?: Array<{ field: string; message: string }> };

async function requestJson(url: string, method: 'PATCH' | 'POST', body: unknown): Promise<{ status: number; body: JsonBody }> {
  try {
    const response = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json().catch(() => ({}))) as JsonBody };
  } catch {
    return { status: 0, body: { message: 'common.genericErrorRefresh' } };
  }
}

/**
 * M04/F2: review of an extracted tender. Original on the left (≥ 1024 px, resizable) or in a tab (phones), lines on
 * the right. Edits live in a local undo/redo history and are autosaved 1.5 s after the last change with
 * PATCH /rows and `baseUpdatedAt` (409 → conflict dialog: reload or overwrite). The sticky footer validates the
 * review into a draft quote.
 */
export function ReviewWorkspace({
  tender,
  locale,
  canEdit,
  canValidate,
  canViewProjects,
  defaultVatRate,
  defaultPaymentTerms,
  onReload,
  respondHref,
}: {
  tender: TenderDetail;
  locale: Locale;
  canEdit: boolean;
  canValidate: boolean;
  canViewProjects: boolean;
  defaultVatRate: number;
  /** Payment terms of the company, proposed when the document gives none. */
  defaultPaymentTerms: string | null;
  onReload: () => Promise<void>;
  /** Client spec 21 Dec 2026 §2.1: when set, « Chiffrer l'appel d'offres » is the main action and the direct quote is secondary. */
  respondHref?: string;
}) {
  const router = useRouter();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.review.ui.${key}`, vars);
  const editable = canEdit && tender.status === 'review';
  // Client report 24 Dec 2026 P2-04: one button creates the quote at any time — here while no answer was sent, then
  // « Convertir » of the answer screen once the general contractor accepted.
  const createsQuote = canValidate && ['received', 'pricing'].includes(tender.responseView?.responseStatus ?? 'received');
  const wide = useMediaQuery('(min-width: 1024px)');
  const compact = !useMediaQuery('(min-width: 640px)');

  const [history, setHistory] = useState<History>(() => createHistory(tender.rows as EditorRow[]));
  const rows = history.present;
  const payloadJson = useMemo(() => JSON.stringify(toRowEdits(rows)), [rows]);
  const [savedJson, setSavedJson] = useState(payloadJson);
  const [failedJson, setFailedJson] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<{ updatedAt: string } | null>(null);
  const [invalidRowIds, setInvalidRowIds] = useState<ReadonlySet<string>>(() => new Set());
  const [sessionRowIds, setSessionRowIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  // Client report 24 Dec 2026 P3-04: « lignes à vérifier » links here with the filter on.
  const [issuesOnly, setIssuesOnly] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('issues') === '1');
  const [mobileTab, setMobileTab] = useState<'lines' | 'original'>('lines');
  const [pane, setPane] = useState(38);
  const [validateOpen, setValidateOpen] = useState(false);
  const [validateBusy, setValidateBusy] = useState(false);
  const [validateErrors, setValidateErrors] = useState<Record<string, string>>({});
  const base = useRef(tender.updatedAt);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const dragging = useRef<{ left: number; width: number } | null>(null);

  const dirty = payloadJson !== savedJson;
  const missing = useMemo(() => missingQuantityRowIds(rows), [rows]);
  const missingSet = useMemo(() => new Set(missing), [missing]);
  const counts = useMemo(() => editorCounts(rows), [rows]);
  const unchecked = useMemo(() => uncheckedRowIds(rows), [rows]);
  const totals = useMemo(() => importedTotals(rows), [rows]);
  const located = rows.find((row) => row.rowId === selectedRowId) ?? null;
  const info = tender.documentInfo ?? null;
  const clientName = useRecord('client', tender.clientId)?.name ?? null;
  // Client report B3: the articles add up to the total BEFORE the document's commercial discount (applied to the quote).
  const discountPercent = typeof info?.totals.discountPercent === 'number' && info.totals.discountPercent > 0 ? info.totals.discountPercent : null;
  const grossTotal =
    typeof info?.totals.beforeDiscount === 'number'
      ? info.totals.beforeDiscount
      : typeof info?.totals.excludingTax === 'number' && typeof info?.totals.discountAmount === 'number'
        ? info.totals.excludingTax + info.totals.discountAmount
        : (info?.totals.excludingTax ?? null);
  const documentTotalCents = typeof grossTotal === 'number' ? Math.round(grossTotal * 100) : null;
  const totalsDiff = documentTotalCents === null ? null : totals.totalCents - documentTotalCents;
  const hasGap = totalsDiff !== null && Math.abs(totalsDiff) > 1;
  const [gapConfirmOpen, setGapConfirmOpen] = useState(false);
  // v3 I24: "Créer le devis" needs at least one article, every quantity, and every alert fixed or checked.
  const blockReason =
    counts.items === 0
      ? t('validateBlockedItems')
      : missing.length > 0
        ? t('validateDisabled', { count: missing.length })
        : unchecked.length > 0
          ? t('validateBlockedChecks', { count: unchecked.length })
          : null;

  const change = useCallback((next: EditorRow[], group: string | null = null) => setHistory((current) => pushHistory(current, next, group)), []);

  // Client report 24 Dec 2026 P1-05: the prices of an offer already sent change only after « Modifier ».
  const sentOffer = useSentOfferConfirm({ tender, locale });
  const changeOffer = useCallback(
    (next: EditorRow[], group: string | null = null) => {
      if (offerKey(next as PricingRow[]) === offerKey(rows as PricingRow[])) change(next, group);
      else sentOffer.run(() => change(next, group));
    },
    [change, rows, sentOffer],
  );
  const deletion = useLineDeletion({ rows, onRows: (apply) => changeOffer(apply(rows)), locale });

  const newRowId = useCallback(() => {
    const id = crypto.randomUUID();
    setSessionRowIds((current) => new Set(current).add(id));
    return id;
  }, []);

  const save = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const sent = toRowEdits(rows);
    const sentJson = JSON.stringify(sent);
    const run = (async () => {
      setSaving(true);
      const result = await requestJson(`/api/tenders/${tender._id}/rows`, 'PATCH', { rows: sent, baseUpdatedAt: base.current, ...(sentOffer.confirmed() ? { confirmSentChange: true } : {}) });
      setSaving(false);
      if (result.status === 200) {
        const saved = result.body.tender as TenderDetail;
        base.current = saved.updatedAt;
        setHistory((current) => ({ ...current, present: mergeServerRows(current.present, saved.rows as EditorRow[]) }));
        setSavedJson(sentJson);
        setFailedJson(null);
        setInvalidRowIds(new Set());
        return true;
      }
      setFailedJson(sentJson);
      if (result.status === 409 && typeof result.body.updatedAt === 'string') {
        setConflict({ updatedAt: result.body.updatedAt });
        return false;
      }
      if (result.status === 409) {
        toast.error(apiMessageText(locale, result.body.message));
        await onReload();
        return false;
      }
      if (result.status === 400) {
        const ids = new Set<string>(Array.isArray(result.body.rowIds) ? (result.body.rowIds as string[]) : []);
        for (const error of result.body.errors ?? []) {
          const id = rowIdOfFieldPath(sent, error.field);
          if (id) ids.add(id);
        }
        setInvalidRowIds(ids);
        toast.error(ids.size > 0 ? translate(locale, 'tenders.review.ui.rowsError') : apiMessageText(locale, result.body.message));
        return false;
      }
      toast.error(apiMessageText(locale, result.body.message));
      return false;
    })();
    inFlight.current = run;
    void run.finally(() => {
      inFlight.current = null;
    });
    return run;
  }, [locale, onReload, rows, sentOffer, tender._id]);

  useEffect(() => {
    if (!editable || !dirty || conflict || payloadJson === failedJson) return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [conflict, dirty, editable, failedJson, payloadJson, save]);

  // Client spec 21 Dec 2026 §1.1 (G1): a tender being worked on is never lost by clicking the menu before the
  // autosave went through (or after it failed). « Enregistrer et quitter » saves at once.
  useUnsavedChangesGuard({ isDirty: editable && dirty, onSave: () => flush(), enabled: editable });

  /** Saves pending edits now (before validating or resetting a row). */
  async function flush(): Promise<boolean> {
    if (inFlight.current) await inFlight.current;
    if (!dirty) return true;
    return save();
  }

  async function resetRow(rowId: string) {
    if (!(await flush())) return;
    const result = await requestJson(`/api/tenders/${tender._id}/reset-row`, 'POST', { rowId });
    if (result.status !== 200) {
      toast.error(apiMessageText(locale, result.body.message));
      return;
    }
    const saved = result.body.tender as TenderDetail;
    base.current = saved.updatedAt;
    const next = saved.rows as EditorRow[];
    setHistory(createHistory(next));
    setSavedJson(JSON.stringify(toRowEdits(next)));
    toast.success(t('resetDone'));
  }

  /** v3 I24: marks every visible row with an alert as checked (one undo step). */
  // Client report I9: an article without its quantity cannot be marked checked: it must be completed.
  const verifiable = useMemo(() => unchecked.filter((rowId) => !missingSet.has(rowId)), [missingSet, unchecked]);
  function markAllVerified() {
    if (verifiable.length === 0) return;
    const ids = new Set(verifiable);
    change(rows.map((row) => (ids.has(row.rowId) ? { ...row, verified: true } : row)));
    toast.success(t('markAllVerifiedDone', { count: ids.size }));
  }

  function locate(rowId: string) {
    setSelectedRowId(rowId);
    if (!wide) setMobileTab('original');
  }

  async function validate(values: ValidateValues) {
    setValidateBusy(true);
    setValidateErrors({});
    if (!(await flush())) {
      setValidateBusy(false);
      return;
    }
    const result = await requestJson(`/api/tenders/${tender._id}/validate`, 'POST', {
      clientId: values.clientId,
      // Client report 17 Dec 2026 B3/B4: the syndic chosen as "Facturer à".
      billToClientId: values.billToClientId || null,
      date: values.date || undefined,
      defaultVatRate: values.defaultVatRate,
      title: values.title || null,
      projectId: values.projectId || null,
      paymentTerms: values.paymentTerms,
      paymentSchedule: values.paymentSchedule,
      retentionPercent: values.retentionPercent,
      retentionMonths: values.retentionMonths,
    });
    setValidateBusy(false);
    if (result.status === 201) {
      const quote = result.body.quote as { _id: string; quoteNumber: string };
      toast.success(t('validated', { number: quote.quoteNumber }));
      router.push(`/quotes/${quote._id}`);
      return;
    }
    if (result.status === 409 && typeof result.body.quoteId === 'string') {
      toast.error(apiMessageText(locale, result.body.message));
      router.push(`/quotes/${result.body.quoteId}`);
      return;
    }
    if (result.status === 400 && Array.isArray(result.body.rowIds)) {
      setInvalidRowIds(new Set(result.body.rowIds as string[]));
      setValidateOpen(false);
    }
    const fieldErrors = apiFieldErrors(locale, result.body.errors);
    setValidateErrors({ ...fieldErrors, general: Object.keys(fieldErrors).length ? '' : apiMessageText(locale, result.body.message) });
    toast.error(apiMessageText(locale, result.body.message));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!editable || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' || key === 'y') {
      event.preventDefault();
      setHistory((current) => (key === 'y' || event.shiftKey ? redo(current) : undo(current)));
    }
  }

  function onSeparatorPointerDown(event: PointerEvent<HTMLDivElement>) {
    const container = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!container) return;
    dragging.current = { left: container.left, width: container.width };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onSeparatorPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragging.current) return;
    setPane(Math.min(70, Math.max(25, ((event.clientX - dragging.current.left) / dragging.current.width) * 100)));
  }

  const saveText = saving ? t('saving') : failedJson === payloadJson && dirty ? t('saveFailed') : dirty ? t('unsaved') : t('saved');
  const viewer = <OriginalViewer tenderId={tender._id} sourceType={tender.sourceType} fileName={tender.original.fileName} located={located} locale={locale} />;
  const editor = (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card" aria-label={t('lines')}>
      {editable ? <LineDeletionToolbar deletion={deletion} className="border-b px-2 py-1.5" /> : null}
      <RowsEditor
        rows={rows}
        editable={editable}
        compact={compact}
        locale={locale}
        issuesOnly={issuesOnly}
        selectedRowId={selectedRowId}
        invalidRowIds={invalidRowIds}
        missingRowIds={missingSet}
        sessionRowIds={sessionRowIds}
        onChange={changeOffer}
        onSelect={setSelectedRowId}
        onReset={(rowId) => void resetRow(rowId)}
        onLocate={locate}
        newRowId={newRowId}
        deletion={deletion}
        defaultVatRate={tender.pricing?.updatedAt ? (tender.pricing.vatRate ?? defaultVatRate) : (documentVatRate(info) ?? defaultVatRate)}
      />
      <DeletedLinesNotice rows={rows} locale={locale} className="border-t px-3 py-1.5" />
    </section>
  );

  return (
    <div className="flex flex-col gap-3" onKeyDown={onKeyDown}>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <Link href="/tenders" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            {t('back')}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate font-heading text-xl font-bold tracking-tight">{tender.title}</h1>
            {/* Client report 28 Dec 2026 BUG-02: the badge counts what is left on screen (none = « Lignes vérifiées »). */}
            <TenderStatusBadge status={tender.status} stats={{ itemCount: counts.items, issueCount: unchecked.length }} settled={tender.responseView?.responseStatus === 'accepted'} testId="review-status" />
          </div>
          {respondHref ? (
            <TenderSteps
              input={{ screen: 'check', unchecked: unchecked.length, missingPrices: totals.unpriced, previewed: Boolean(tender.pricedFile && !tender.pricedFile.stale), responseStatus: tender.responseView?.responseStatus ?? 'received' }}
              links={{ price: respondHref, preview: respondHref, send: respondHref }}
            />
          ) : null}
          <p className="text-xs text-muted-foreground" data-testid="review-counters">
            {t(counts.sections === 1 ? 'countersOneSection' : 'counters', { items: counts.items, sections: counts.sections, issues: counts.issues })}
            {counts.hidden > 0 ? ` · ${t('hiddenCount', { count: counts.hidden })}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Switch id="review-issues-filter" checked={issuesOnly} onCheckedChange={setIssuesOnly} data-testid="review-issues-filter" />
            <Label htmlFor="review-issues-filter" className="text-sm">
              {t('issuesOnly')}
            </Label>
          </div>
          {editable ? (
            <>
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="icon" className="size-9" aria-label={t('undo')} disabled={history.past.length === 0} onClick={() => setHistory(undo)} data-testid="review-undo">
                  <Undo2Icon className="size-4" aria-hidden />
                </Button>
                <Button type="button" variant="outline" size="icon" className="size-9" aria-label={t('redo')} disabled={history.future.length === 0} onClick={() => setHistory(redo)} data-testid="review-redo">
                  <Redo2Icon className="size-4" aria-hidden />
                </Button>
              </div>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite" data-testid="review-save-state" data-state={saving ? 'saving' : dirty ? 'dirty' : 'saved'}>
                {saving ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : !dirty ? <CheckCircle2Icon className="size-3.5 text-emerald-700" aria-hidden /> : null}
                {saveText}
              </span>
            </>
          ) : null}
        </div>
      </div>
      {editable ? <p className="hidden text-xs text-muted-foreground lg:block">{t('shortcuts')}</p> : canEdit ? null : <p className="text-xs text-muted-foreground">{t('readOnly')}</p>}
      <UnitDatalist locale={locale} />
      <TenderSenderCard tender={tender} canEdit={canEdit} onSaved={onReload} />
      <DocumentInfoCard info={info} locale={locale} clientName={clientName} />

      {wide ? (
        <div className="flex h-[calc(100dvh-15rem)] min-h-[520px] gap-0">
          <div style={{ width: `${pane}%` }} className="min-w-0 pr-1">
            {viewer}
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t('resize')}
            aria-valuemin={25}
            aria-valuemax={70}
            aria-valuenow={Math.round(pane)}
            tabIndex={0}
            className="w-2 shrink-0 cursor-col-resize rounded bg-border/60 hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
            onPointerDown={onSeparatorPointerDown}
            onPointerMove={onSeparatorPointerMove}
            onPointerUp={() => {
              dragging.current = null;
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') setPane((value) => Math.max(25, value - 5));
              if (event.key === 'ArrowRight') setPane((value) => Math.min(70, value + 5));
            }}
            data-testid="review-resize"
          />
          <div className="min-w-0 flex-1 pl-1">{editor}</div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div role="tablist" aria-label={t('lines')} className="inline-flex w-full rounded-lg border bg-background p-1">
            {(['lines', 'original'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`review-tab-${tab}`}
                aria-selected={mobileTab === tab}
                aria-controls={`review-panel-${tab}`}
                className={cn('min-h-10 flex-1 rounded-md text-sm font-medium', mobileTab === tab ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
                onClick={() => setMobileTab(tab)}
                data-testid={`review-tab-${tab}`}
              >
                {t(tab)}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`review-panel-${mobileTab}`} aria-labelledby={`review-tab-${mobileTab}`} className="h-[calc(100dvh-17rem)] min-h-[420px]">
            {mobileTab === 'lines' ? editor : viewer}
          </div>
        </div>
      )}

      {tender.status === 'review' ? (
        <div
          className="sticky bottom-0 z-20 -mx-1 flex flex-col gap-2 border-t bg-background px-3 py-2.5 shadow-[0_-6px_16px_-10px_rgba(15,23,42,0.25)] lg:flex-row lg:items-center lg:justify-between"
          data-testid="review-bottom-bar"
        >
          <div className="flex min-w-0 flex-col gap-1 text-[13px] sm:text-sm">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {unchecked.length > 0 ? (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300" data-testid="review-to-check">
                  <AlertTriangleIcon className="size-3.5" aria-hidden />
                  {t('toCheckCount', { count: unchecked.length })}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300" data-testid="review-to-check">
                  <CheckCircle2Icon className="size-3.5" aria-hidden />
                  {t('allChecked')}
                </span>
              )}
              {totals.unpriced > 0 ? <span className="text-rose-700 dark:text-rose-300" data-testid="review-unpriced">{t('unpricedCount', { count: totals.unpriced })}</span> : null}
              {totals.withoutVat > 0 ? <span className="text-muted-foreground" data-testid="review-without-vat">{t('withoutVatCount', { count: totals.withoutVat })}</span> : null}
            </p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground" data-testid="review-totals" title={t('totalsHint')}>
              <span className="font-medium text-foreground">{t('totalsImported', { amount: formatCents(locale, totals.totalCents) })}</span>
              {documentTotalCents !== null ? (
                <>
                  <span>{t(discountPercent ? 'totalsBeforeDiscount' : 'totalsDoc', { amount: formatCents(locale, documentTotalCents) })}</span>
                  {totalsDiff !== null && Math.abs(totalsDiff) <= 1 ? (
                    <span className="font-medium text-emerald-700 dark:text-emerald-300" data-testid="review-totals-state" data-state="match">
                      {t('totalsMatch')}
                    </span>
                  ) : (
                    <span className="font-medium text-rose-700 dark:text-rose-300" data-testid="review-totals-state" data-state="diff">
                      {t('totalsDiff', { amount: formatCents(locale, totalsDiff ?? 0) })}
                    </span>
                  )}
                </>
              ) : (
                <span className="hidden sm:inline">{t('totalsNoDoc')}</span>
              )}
            </p>
            {discountPercent || totals.options > 0 ? (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground" data-testid="review-totals-extra">
                {discountPercent ? (
                  <span data-testid="review-totals-discount">
                    {t('totalsDiscount', {
                      percent: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 }).format(discountPercent),
                      // Client report 17 Dec 2026 B3/B4: same rounding as the quote (discount rounded, then subtracted).
                      amount: formatCents(locale, totals.totalCents - Math.round((totals.totalCents * discountPercent) / 100)),
                    })}
                  </span>
                ) : null}
                {totals.options > 0 ? <span data-testid="review-totals-options">{t('totalsOptions', { count: totals.options, amount: formatCents(locale, totals.optionsCents) })}</span> : null}
              </p>
            ) : null}
          </div>
          {/* On a phone the two actions share one line: the bar left little room for the lines themselves. */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-end">
            {createsQuote && blockReason ? (
              <p id="review-validate-reason" className="col-span-2 text-sm font-medium text-rose-700 sm:max-w-xs sm:text-right dark:text-rose-300" data-testid="review-validate-reason">
                {blockReason}
              </p>
            ) : null}
            {editable && verifiable.length > 0 ? (
              <Button type="button" variant="outline" className="col-span-2 min-h-11 sm:min-h-9" onClick={markAllVerified} data-testid="review-mark-all-verified">
                <CheckCheckIcon className="size-4" aria-hidden />
                {t('markAllVerified')}
              </Button>
            ) : null}
            {createsQuote ? (
              <Button
                type="button"
                variant={respondHref ? 'outline' : 'default'}
                className={cn('h-auto min-h-11 py-1.5 whitespace-normal sm:min-h-9', !respondHref && 'col-span-2')}
                disabled={blockReason !== null || validateBusy}
                aria-describedby={blockReason ? 'review-validate-reason' : undefined}
                // Client report I9: a total that does not match the document asks first.
                onClick={() => (hasGap ? setGapConfirmOpen(true) : setValidateOpen(true))}
                data-testid="review-validate-open"
              >
                {t('validateOpen')}
              </Button>
            ) : null}
            {respondHref ? (
              <Button asChild className={cn('h-auto min-h-11 py-1.5 whitespace-normal sm:min-h-9', !createsQuote && 'col-span-2')}>
                <Link href={respondHref} data-testid="review-respond-footer">
                  <SendIcon className="size-4" aria-hidden />
                  {translate(locale, 'tenderResponse.respond.title')}
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {validateOpen ? (
        <ValidateDialog
          open={validateOpen}
          onOpenChange={setValidateOpen}
          initial={{ clientId: tender.clientId, projectId: tender.projectId, title: cleanSubject(info?.subject) ?? tender.title, documentClientName: info?.clientName ?? null, documentSyndicName: info?.syndicName ?? null }}
          defaultVatRate={documentVatRate(info) ?? defaultVatRate}
          terms={{ paymentTerms: info?.paymentTerms ?? defaultPaymentTerms, paymentSchedule: info?.paymentSchedule ?? [] }}
          canViewProjects={canViewProjects}
          busy={validateBusy}
          errors={validateErrors}
          onSubmit={(values) => void validate(values)}
        />
      ) : null}

      <LotDeletionDialog deletion={deletion} />
      {sentOffer.dialog}

      <AlertDialog open={gapConfirmOpen} onOpenChange={setGapConfirmOpen}>
        <AlertDialogContent data-testid="review-gap-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('gapTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('gapBody', {
                imported: formatCents(locale, totals.totalCents),
                document: formatCents(locale, documentTotalCents ?? 0),
                amount: formatCents(locale, totalsDiff ?? 0),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="review-gap-review">{t('gapReview')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="review-gap-continue"
              onClick={() => {
                setGapConfirmOpen(false);
                setValidateOpen(true);
              }}
            >
              {t('gapContinue')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={conflict !== null}>
        <AlertDialogContent data-testid="review-conflict">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('conflictTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('conflictBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => void onReload()} data-testid="review-conflict-reload">
              {t('reload')}
            </AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                if (!conflict) return;
                base.current = conflict.updatedAt;
                setConflict(null);
                setFailedJson(null);
              }}
              data-testid="review-conflict-overwrite"
            >
              {t('overwrite')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
