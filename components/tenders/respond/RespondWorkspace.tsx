'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { CheckCircle2Icon, ChevronDownIcon, DownloadIcon, FileTextIcon, ListChecksIcon, Loader2Icon, MoveIcon, SendIcon, StampIcon } from 'lucide-react';
import { toast } from 'sonner';

import { AcceptDialog, AnswerSendDialog, CloseDialog } from '@/components/tenders/respond/AnswerDialogs';
import { DecimalDraftInput } from '@/components/tenders/respond/fields';
import { LotDeletionDialog, useLineDeletion } from '@/components/tenders/LineDeletion';
import { useSentOfferConfirm } from '@/components/tenders/SentOfferConfirm';
import { PositionsTable, type SpecialKind } from '@/components/tenders/respond/PositionsTable';
import { ZonePages } from '@/components/tenders/respond/ZonePages';
import { TenderDeadlineBadge, TenderResponseBadge } from '@/components/tenders/TenderResponseBadge';
import { ValidateDialog, type ValidateValues } from '@/components/tenders/validate-dialog';
import { TenderSenderCard } from '@/components/tenders/SenderFields';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { TenderDetail } from '@/hooks/useTender';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { translate } from '@/lib/i18n/messages';
import { cleanSubject, documentVatRate } from '@/lib/tenders/document-info';
import { computeTenderPricing, formatEuros, type PricingRow } from '@/lib/tenders/pricing';
import { canMoveResponseStatus, TENDER_CLOSED_STATUSES, type TenderResponseStatus } from '@/lib/tenders/response';
import { toRowEdits, uncheckedRowIds, type EditorRow } from '@/lib/tenders/review-editor';
import { uploadTenderAttachment } from '@/lib/tenders/upload-client';
import type { TenderZone } from '@/lib/tenders/zones';
import { offerKey } from '@/lib/tenders/sent-offer';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
const AUTOSAVE_MS = 1500;

type Settings = { adjustmentPercent: number; vatRate: number; validityDays: number; leadTime: string; reservations: string };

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

function settingsOf(tender: TenderDetail, defaultVatRate: number): Settings {
  return {
    adjustmentPercent: tender.pricing?.adjustmentPercent ?? 0,
    vatRate: tender.pricing?.vatRate ?? defaultVatRate,
    validityDays: (tender.pricing?.updatedAt ? tender.pricing.validityDays : null) ?? tender.documentInfo?.validityDays ?? tender.pricing?.validityDays ?? 90,
    leadTime: tender.pricing?.leadTime ?? '',
    reservations: tender.pricing?.reservations ?? '',
  };
}

function viewerKind(tender: TenderDetail): 'pdf' | 'image' | null {
  if (tender.original.mimeType === 'application/pdf') return 'pdf';
  if (tender.original.mimeType.startsWith('image/')) return 'image';
  return null;
}

/**
 * Client spec 21 Dec 2026 §2.4 / §2.5: « Répondre à l'AO ». The original document with its price zones on the left,
 * the positions on the right — one state, so a price typed in a zone is in the table and the reverse. Totals with the
 * page carry-overs, the global percentage, VAT and TTC; cover letter terms. Rows, zones and terms are autosaved
 * 1.5 s after the last change (and before generating / sending); leaving with unsaved changes asks first (§1.1).
 */
export function RespondWorkspace({
  tender,
  locale,
  canEdit,
  canConvert,
  canViewQuotes,
  canViewProjects,
  defaultVatRate,
  onReload,
}: {
  tender: TenderDetail;
  locale: Locale;
  canEdit: boolean;
  canConvert: boolean;
  canViewQuotes: boolean;
  canViewProjects: boolean;
  defaultVatRate: number;
  onReload: () => Promise<void>;
}) {
  const router = useRouter();
  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.respond.${key}`, vars), [locale]);
  const wide = useMediaQuery('(min-width: 1280px)');
  const status: TenderResponseStatus = tender.responseView?.responseStatus ?? 'received';
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const closed = TENDER_CLOSED_STATUSES.includes(status) && status !== 'accepted';
  const editable = canEdit && tender.status === 'review' && !closed;
  const negotiable = status === 'accepted';
  const kind = viewerKind(tender);

  const [rows, setRows] = useState<EditorRow[]>(() => tender.rows as EditorRow[]);
  const [zones, setZones] = useState<TenderZone[]>(() => tender.zones ?? []);
  const [settings, setSettings] = useState<Settings>(() => settingsOf(tender, defaultVatRate));
  const rowsJson = useMemo(() => JSON.stringify(toRowEdits(rows)), [rows]);
  const zonesJson = useMemo(() => JSON.stringify(zones), [zones]);
  const settingsJson = useMemo(() => JSON.stringify(settings), [settings]);
  const [saved, setSaved] = useState({ rows: rowsJson, zones: zonesJson, settings: settingsJson });
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const base = useRef(tender.updatedAt);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const latest = useRef({ rowsJson, zonesJson, settingsJson, rows, zones, settings });
  latest.current = { rowsJson, zonesJson, settingsJson, rows, zones, settings };

  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [editZones, setEditZones] = useState(false);
  const [tab, setTab] = useState<'positions' | 'original'>('positions');
  const [busy, setBusy] = useState<null | 'priced' | 'letter' | 'convert'>(null);
  const sentOffer = useSentOfferConfirm({ tender, locale });
  const [sendOpen, setSendOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [closeStatus, setCloseStatus] = useState<'refused' | 'no_follow_up' | null>(null);
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertErrors, setConvertErrors] = useState<Record<string, string>>({});

  const dirty = rowsJson !== saved.rows || zonesJson !== saved.zones || settingsJson !== saved.settings;

  const pricingRows: PricingRow[] = useMemo(() => rows.map((row) => ({ ...row, mention: row.mention ?? null })), [rows]);
  const rowsById = useMemo(() => new Map(pricingRows.map((row) => [row.rowId, row] as const)), [pricingRows]);
  // Same rule as the server's rowsToCheck: the quote is created only from checked lines (review page).
  const unchecked = useMemo(() => uncheckedRowIds(rows), [rows]);
  const pricing = useMemo(() => computeTenderPricing(pricingRows, zones, { adjustmentPercent: settings.adjustmentPercent, vatRate: settings.vatRate }), [pricingRows, zones, settings.adjustmentPercent, settings.vatRate]);
  // A special line removed by the user takes its boxes with it.
  useEffect(() => {
    setZones((current) => (current.some((zone) => zone.rowId && !rowsById.has(zone.rowId)) ? current.filter((zone) => !zone.rowId || rowsById.has(zone.rowId)) : current));
  }, [rowsById]);
  const itemRows = useMemo(() => pricingRows.filter((row) => row.kind === 'item' && !row.hidden), [pricingRows]);
  const datasheetCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of tender.responseView?.attachments ?? []) if (item.kind === 'datasheet' && item.rowId) counts.set(item.rowId, (counts.get(item.rowId) ?? 0) + 1);
    return counts;
  }, [tender.responseView?.attachments]);

  const save = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) await inFlight.current;
    const run = (async () => {
      const current = latest.current;
      setSaving(true);
      setSaveFailed(false);
      let ok = true;
      const next = { ...saved };
      if (current.rowsJson !== saved.rows) {
        const result = await sendBusinessRequest<{ tender: TenderDetail }>(`/api/tenders/${tender._id}/rows`, 'PATCH', { rows: JSON.parse(current.rowsJson), baseUpdatedAt: base.current, ...(sentOffer.confirmed() ? { confirmSentChange: true } : {}) });
        if (result.ok) {
          base.current = result.data.tender.updatedAt;
          next.rows = current.rowsJson;
        } else {
          ok = false;
          if (result.status === 409 && /conflict/.test(String(result.message))) setConflict(true);
        }
      }
      if (ok && current.zonesJson !== saved.zones) {
        const result = await sendBusinessRequest(`/api/tenders/${tender._id}/zones`, 'PUT', { zones: current.zones });
        if (result.ok) next.zones = current.zonesJson;
        else ok = false;
      }
      if (ok && current.settingsJson !== saved.settings) {
        const value = current.settings;
        const result = await sendBusinessRequest(`/api/tenders/${tender._id}/pricing`, 'PUT', {
          adjustmentPercent: value.adjustmentPercent,
          vatRate: value.vatRate,
          validityDays: value.validityDays,
          leadTime: value.leadTime || null,
          reservations: value.reservations || null,
          ...(sentOffer.confirmed() ? { confirmSentChange: true } : {}),
        });
        if (result.ok) next.settings = current.settingsJson;
        else {
          ok = false;
          toast.error(apiMessageText(locale, result.message));
        }
      }
      setSaved(next);
      setSaving(false);
      setSaveFailed(!ok);
      // The first save moves « Reçu » to « En chiffrage » on the server: reload so the badge shows it.
      if (ok && statusRef.current === 'received') void onReload();
      return ok;
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      if (inFlight.current === run) inFlight.current = null;
    }
  }, [locale, saved, sentOffer, tender._id, onReload]);

  useUnsavedChangesGuard({ isDirty: dirty && editable, onSave: save, enabled: editable });

  // Lines checked or edited on the review page (« Vérifier les lignes ») come back here: a newer server version
  // replaces the rows when nothing is pending locally (an older cached copy never overwrites a fresher save).
  useEffect(() => {
    if (dirty || saving || inFlight.current) return;
    if (new Date(tender.updatedAt).getTime() <= new Date(base.current).getTime()) return;
    base.current = tender.updatedAt;
    const fresh = tender.rows as EditorRow[];
    setRows(fresh);
    setSaved((current) => ({ ...current, rows: JSON.stringify(toRowEdits(fresh)) }));
  }, [tender.updatedAt, tender.rows, dirty, saving]);

  useEffect(() => {
    if (!dirty || !editable || conflict) return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [rowsJson, zonesJson, settingsJson, dirty, editable, conflict, save]);

  /** Client report 24 Dec 2026 P1-05: a change of the amounts of an offer already sent asks first. */
  const applyRows = useCallback(
    (change: (current: readonly EditorRow[]) => EditorRow[]) => {
      const before = latest.current.rows;
      const run = () => setRows((current) => change(current));
      if (offerKey(change(before) as PricingRow[]) === offerKey(before as PricingRow[])) run();
      else sentOffer.run(run);
    },
    [sentOffer],
  );
  const deletion = useLineDeletion({ rows, onRows: applyRows, locale });

  function changeRow(rowId: string, patch: Partial<EditorRow>) {
    applyRows((current) => current.map((row) => (row.rowId === rowId ? { ...row, ...patch, editedByUser: true } : row)));
  }

  function addSpecial(special: SpecialKind) {
    const rowId = crypto.randomUUID();
    const row: EditorRow = {
      rowId,
      kind: 'item',
      number: null,
      level: 0,
      parentRowId: null,
      description: special === 'option' ? t('specialOption') : special === 'variant' ? t('specialVariant') : t('specialPm'),
      unit: special === 'pm' ? null : 'ft',
      quantity: 1,
      unitPriceExcludingTax: null,
      vatRate: null,
      sourceRef: {},
      confidence: 1,
      issues: [],
      editedByUser: true,
      hidden: false,
      verified: true,
      option: special !== 'pm',
      variant: special === 'variant',
      mention: special === 'pm' ? 'pm' : null,
      proposedProduct: null,
      addedByUser: true,
    };
    applyRows((current) => {
      const at = selectedRowId ? current.findIndex((entry) => entry.rowId === selectedRowId) : -1;
      return at >= 0 ? [...current.slice(0, at + 1), row, ...current.slice(at + 1)] : [...current, row];
    });
    setSelectedRowId(rowId);
  }

  async function attachDatasheet(rowId: string, file: File) {
    const uploaded = await uploadTenderAttachment(file);
    if (!uploaded) {
      toast.error(translate(locale, 'tenderResponse.import.attachmentFailed', { name: file.name }));
      return;
    }
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}/attachments`, 'POST', { attachments: [{ ...uploaded, kind: 'datasheet', rowId }] });
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    await onReload();
  }

  async function generate(kindOf: 'priced' | 'letter') {
    if (dirty && !(await save())) return;
    setBusy(kindOf);
    const result = await sendBusinessRequest<{ pricedCount?: number; missing?: string[] }>(`/api/tenders/${tender._id}/${kindOf === 'priced' ? 'priced-file' : 'offer-letter'}${kindOf === 'letter' ? `?locale=${locale}` : ''}`, 'POST', {});
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    if (kindOf === 'priced') {
      const total = result.data.pricedCount ?? 0;
      const missing = result.data.missing ?? [];
      const values = { count: total - missing.length, total };
      // « Ready » only when every priced article is in the document (client list 23 Dec 2026 §1).
      if (missing.length) toast.warning(t('pricedPartial', values), { description: t('pricedMissing', { list: missing.slice(0, 12).join(', ') + (missing.length > 12 ? '…' : '') }), duration: 12000 });
      else toast.success(t('pricedReady', values), { description: pricing.missingPriceRowIds.length ? t('pricedUnpriced', { count: pricing.missingPriceRowIds.length }) : undefined });
    } else toast.success(t('letterReady'));
    await onReload();
  }

  /** Client report 24 Dec 2026 P1-04: the file is made from the values on screen at each download. */
  async function download(kindOf: 'priced' | 'letter') {
    if (dirty && !(await save())) return;
    setBusy(kindOf);
    const path = kindOf === 'priced' ? 'priced-file' : 'offer-letter';
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}/${path}${kindOf === 'letter' ? `?locale=${locale}` : ''}`, 'POST', {});
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    window.location.assign(`/api/tenders/${tender._id}/${path}?download=1`);
    await onReload();
  }

  /** The acceptance compares the prices sent with the prices saved now. */
  async function openAccept() {
    if (dirty && !(await save())) return;
    await onReload();
    setAcceptOpen(true);
  }

  async function openSend() {
    if (dirty && !(await save())) return;
    await onReload();
    setSendOpen(true);
  }

  async function convert(values: ValidateValues) {
    if (dirty && !(await save())) return;
    setBusy('convert');
    setConvertErrors({});
    const result = await sendBusinessRequest<{ quote: { _id: string; quoteNumber: string } }>(`/api/tenders/${tender._id}/validate`, 'POST', {
      clientId: values.clientId,
      billToClientId: values.billToClientId || null,
      date: values.date || undefined,
      defaultVatRate: values.defaultVatRate,
      title: values.title || null,
      projectId: values.projectId || null,
    });
    setBusy(null);
    if (result.ok) {
      toast.success(translate(locale, 'tenders.review.ui.validated', { number: result.data.quote.quoteNumber }));
      router.push(`/quotes/${result.data.quote._id}`);
      return;
    }
    const fieldErrors = apiFieldErrors(locale, result.errors);
    setConvertErrors({ ...fieldErrors, general: Object.keys(fieldErrors).length ? '' : apiMessageText(locale, result.message) });
    toast.error(apiMessageText(locale, result.message));
  }

  async function reopen() {
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}/response-status`, 'POST', { status: 'pricing' });
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    else await onReload();
  }

  const info = tender.documentInfo ?? null;
  const saveState = conflict ? t('conflict') : saving ? t('saving') : saveFailed ? t('saveFailed') : dirty ? t('unsaved') : t('saved');
  const acceptance = tender.responseView?.acceptance ?? null;
  const closure = tender.responseView?.closure ?? null;

  const header = (
    <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto min-w-0 truncate font-heading text-lg font-bold tracking-tight sm:text-xl">{tender.title}</h1>
        <TenderResponseBadge status={status} />
        <TenderDeadlineBadge deadline={tender.responseView?.info.submissionDeadline ?? null} status={status} />
      </div>
      {acceptance ? (
        <p className="text-xs text-emerald-800 dark:text-emerald-200">
          {t('acceptedOn', { date: displayDay(acceptance.date, locale), channel: t(`channels.${acceptance.channel ?? 'phone'}`) })}
          {acceptance.contactName ? ` · ${acceptance.contactName}` : ''}
        </p>
      ) : null}
      {closure?.reason ? <p className="text-xs text-muted-foreground">{t('closedReason', { reason: closure.reason })}</p> : null}
      {negotiable && editable ? <p className="rounded-md bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">{t('negotiated')}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href={`/tenders/${tender._id}/review`} data-testid="respond-check-lines">
            <ListChecksIcon className="size-4" aria-hidden />
            {t('checkLines')}
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={`/api/tenders/${tender._id}/original?download=1`}>
            <DownloadIcon className="size-4" aria-hidden />
            {t('downloadOriginal')}
          </a>
        </Button>
        {kind && editable ? (
          <Button type="button" variant={editZones ? 'default' : 'ghost'} size="sm" aria-pressed={editZones} onClick={() => setEditZones((value) => !value)} data-testid="respond-edit-zones">
            <MoveIcon className="size-4" aria-hidden />
            {editZones ? t('doneZones') : t('editZones')}
          </Button>
        ) : null}
        <span className="flex-1" />
        <span className={cn('text-xs', conflict || saveFailed ? 'text-rose-700' : 'text-muted-foreground')} aria-live="polite" data-testid="respond-save-state">
          {saveState}
        </span>
        {conflict ? (
          <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
            {t('reload')}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1">
          <Button type="button" variant="outline" size="sm" disabled={!canEdit || busy !== null || tender.status !== 'review'} onClick={() => void generate('priced')} data-testid="respond-generate-priced">
            {busy === 'priced' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <StampIcon className="size-4" aria-hidden />}
            {t('generatePriced')}
          </Button>
          {tender.pricedFile ? (
            <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('downloadPriced')} disabled={busy !== null} onClick={() => (canEdit && tender.status === 'review' ? void download('priced') : window.location.assign(`/api/tenders/${tender._id}/priced-file?download=1`))} data-testid="respond-download-priced">
              <DownloadIcon className="size-4" aria-hidden />
            </Button>
          ) : null}
        </div>
        <div className="inline-flex items-center gap-1">
          <Button type="button" variant="outline" size="sm" disabled={!canEdit || busy !== null} onClick={() => void generate('letter')} data-testid="respond-generate-letter">
            {busy === 'letter' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <FileTextIcon className="size-4" aria-hidden />}
            {t('generateLetter')}
          </Button>
          {tender.offerLetter ? (
            <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('downloadLetter')} disabled={busy !== null} onClick={() => (canEdit ? void download('letter') : window.location.assign(`/api/tenders/${tender._id}/offer-letter?download=1`))} data-testid="respond-download-letter">
              <DownloadIcon className="size-4" aria-hidden />
            </Button>
          ) : null}
        </div>
        <span className="flex-1" />
        {/* Client report 24 Dec 2026 P3-03: once accepted there is nothing left to send. */}
        {canEdit && !closed && status !== 'accepted' ? (
          <Button type="button" size="sm" onClick={() => void openSend()} disabled={busy !== null} data-testid="respond-send-open">
            <SendIcon className="size-4" aria-hidden />
            {t('send')}
          </Button>
        ) : null}
        {canEdit ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" data-testid="respond-status-menu">
                {t('statusLabel')}
                <ChevronDownIcon className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={!canMoveResponseStatus(status, 'accepted')} onSelect={() => void openAccept()} data-testid="respond-accept">
                {t('accept')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canMoveResponseStatus(status, 'refused')} onSelect={() => setCloseStatus('refused')} data-testid="respond-refuse">
                {t('refuse')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canMoveResponseStatus(status, 'no_follow_up')} onSelect={() => setCloseStatus('no_follow_up')} data-testid="respond-no-follow-up">
                {t('noFollowUp')}
              </DropdownMenuItem>
              {canMoveResponseStatus(status, 'pricing') ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void reopen()}>{t('reopen')}</DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {tender.quoteId && canViewQuotes ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`/quotes/${tender.quoteId}`} data-testid="respond-open-quote">
              {t('openQuote')}
            </Link>
          </Button>
        ) : status === 'accepted' && canConvert && tender.status === 'review' ? (
          <>
            {unchecked.length > 0 ? (
              <p id="respond-convert-reason" className="text-xs font-medium text-amber-800 dark:text-amber-200" data-testid="respond-convert-reason">
                {t('convertNeedsCheck', { count: unchecked.length })}{' '}
                <Link href={`/tenders/${tender._id}/review?issues=1`} className="underline underline-offset-2">
                  {t('checkLines')}
                </Link>
              </p>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => setConvertOpen(true)}
              disabled={busy !== null || unchecked.length > 0}
              aria-describedby={unchecked.length > 0 ? 'respond-convert-reason' : undefined}
              data-testid="respond-convert"
            >
              <CheckCircle2Icon className="size-4" aria-hidden />
              {t('convert')}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );

  const totalsPanel = (
    <div className="space-y-3 border-t bg-card p-3" data-testid="respond-totals">
      <div className="grid gap-3 sm:grid-cols-2">
        <dl className="space-y-1 text-sm">
          {/* The last page ends on the TOTAL: only the pages before it carry an « À reporter ». */}
          {Object.entries(pricing.carryByPage).length > 1
            ? Object.entries(pricing.carryByPage).slice(0, -1).map(([page, cents]) => (
                <div key={page} className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <dt>{t('carry', { page })}</dt>
                  <dd className="tabular-nums">{formatEuros(cents)}</dd>
                </div>
              ))
            : null}
          <div className="flex justify-between gap-2 font-semibold">
            <dt>{t('totalExclTax')}</dt>
            <dd className="tabular-nums" data-testid="respond-total-excl">
              {formatEuros(pricing.totalExclTax)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt>
              <Label htmlFor="respond-adjustment">{t('adjustment')}</Label>
              <span className="block text-[11px] text-muted-foreground">{t('adjustmentHint')}</span>
            </dt>
            <dd className="flex items-center gap-1">
              <DecimalDraftInput
                id="respond-adjustment"
                min={-100}
                max={1000}
                allowNegative
                locale={locale}
                className="h-8 w-24"
                disabled={!editable}
                value={settings.adjustmentPercent}
                onValueChange={(next) => sentOffer.run(() => setSettings((value) => ({ ...value, adjustmentPercent: next })))}
              />
              <span className="text-sm">%</span>
            </dd>
          </div>
          {pricing.adjustmentCents ? (
            <div className="flex justify-between gap-2 text-xs">
              <dt>{settings.adjustmentPercent < 0 ? translate(locale, 'tenderResponse.letter.discount', { percent: `${Math.abs(settings.adjustmentPercent)} %` }) : translate(locale, 'tenderResponse.letter.markUp', { percent: `${settings.adjustmentPercent} %` })}</dt>
              <dd className="tabular-nums">{formatEuros(pricing.adjustmentCents)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-2">
            <dt>{t('offerExclTax')}</dt>
            <dd className="tabular-nums">{formatEuros(pricing.offerExclTax)}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-1">
              <Label htmlFor="respond-vat">{t('vat')}</Label>
              <DecimalDraftInput id="respond-vat" min={0} max={100} locale={locale} className="h-7 w-16" disabled={!editable} value={settings.vatRate} onValueChange={(next) => setSettings((value) => ({ ...value, vatRate: next }))} />
              <span className="text-xs">%</span>
            </dt>
            <dd className="tabular-nums">{formatEuros(pricing.vatCents)}</dd>
          </div>
          <div className="flex justify-between gap-2 font-semibold">
            <dt>{t('totalInclTax')}</dt>
            <dd className="tabular-nums" data-testid="respond-total-incl">
              {formatEuros(pricing.offerInclTax)}
            </dd>
          </div>
          {pricing.optionsExclTax ? <p className="text-xs text-muted-foreground">{t('optionsTotal', { amount: formatEuros(pricing.optionsExclTax) })}</p> : null}
        </dl>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('letter')}</legend>
          <div className="grid grid-cols-[6rem_1fr] items-center gap-2">
            <Label htmlFor="respond-validity" className="text-xs">
              {t('validityDays')}
            </Label>
            <NumberInput id="respond-validity" min={1} max={730} className="h-8 w-24" disabled={!editable} value={settings.validityDays} onValueChange={(next) => (next === null ? undefined : setSettings((value) => ({ ...value, validityDays: next })))} />
            <Label htmlFor="respond-lead-time" className="text-xs">
              {t('leadTime')}
            </Label>
            <Input id="respond-lead-time" className="h-8" maxLength={300} placeholder={t('leadTimePlaceholder')} disabled={!editable} value={settings.leadTime} onChange={(event) => setSettings((value) => ({ ...value, leadTime: event.target.value }))} />
          </div>
          <Label htmlFor="respond-reservations" className="text-xs">
            {t('reservations')}
          </Label>
          <Textarea id="respond-reservations" rows={2} maxLength={4000} placeholder={t('reservationsPlaceholder')} disabled={!editable} value={settings.reservations} onChange={(event) => setSettings((value) => ({ ...value, reservations: event.target.value }))} />
        </fieldset>
      </div>
    </div>
  );

  const table = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <PositionsTable
          rows={rows}
          pricing={pricing}
          editable={editable}
          negotiable={negotiable}
          selectedRowId={selectedRowId}
          datasheetCounts={datasheetCounts}
          onSelectRow={setSelectedRowId}
          onChangeRow={changeRow}
          onAddSpecial={addSpecial}
          onRemoveRow={(rowId) => applyRows((current) => current.filter((row) => row.rowId !== rowId))}
          deletion={deletion}
          onAttachDatasheet={(rowId, file) => void attachDatasheet(rowId, file)}
          locale={locale}
          t={t}
        />
      </div>
      {totalsPanel}
    </div>
  );

  const original = kind ? (
    <ZonePages
      url={`/api/tenders/${tender._id}/original`}
      kind={kind}
      zones={zones}
      onZonesChange={setZones}
      rowsById={rowsById}
      pricing={pricing}
      itemRows={itemRows}
      editable={editable}
      editZones={editZones}
      selectedRowId={selectedRowId}
      onSelectRow={setSelectedRowId}
      onPrice={(rowId, cents) => changeRow(rowId, { unitPriceExcludingTax: cents })}
      onProduct={(rowId, text) => changeRow(rowId, { proposedProduct: text })}
      locale={locale}
      t={t}
    />
  ) : (
    <p className="p-4 text-sm text-muted-foreground">{t('noViewer')}</p>
  );

  return (
    <div className="flex flex-col gap-3">
      {header}
      <TenderSenderCard tender={tender} canEdit={canEdit} onSaved={onReload} />
      {editZones ? <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">{t('editZonesHint')}</p> : null}
      {wide ? (
        <div className="grid h-[calc(100dvh-15rem)] min-h-[520px] grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] overflow-hidden rounded-2xl border bg-card">
          <div className="min-h-0 border-r">{original}</div>
          <div className="min-h-0">{table}</div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <div role="tablist" className="flex border-b">
            {(['positions', 'original'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={cn('min-h-11 flex-1 text-sm font-medium', tab === value ? 'border-b-2 border-primary text-foreground' : 'text-muted-foreground')}
                onClick={() => setTab(value)}
              >
                {value === 'positions' ? t('positions') : t('original')}
              </button>
            ))}
          </div>
          <div className="h-[calc(100dvh-14rem)] min-h-[480px]">{tab === 'positions' ? table : original}</div>
        </div>
      )}

      {sendOpen ? <AnswerSendDialog open={sendOpen} onOpenChange={setSendOpen} tender={tender} onSent={onReload} uncheckedCount={unchecked.length} missingPrices={pricing.missingPriceRowIds.length} onShowPositions={() => {
        setSendOpen(false);
        setTab('positions');
        setSelectedRowId(pricing.missingPriceRowIds[0] ?? null);
      }} t={t} locale={locale} /> : null}
      {acceptOpen ? <AcceptDialog open={acceptOpen} onOpenChange={setAcceptOpen} tender={tender} onDone={onReload} t={t} locale={locale} /> : null}
      <LotDeletionDialog deletion={deletion} />
      {sentOffer.dialog}
      <CloseDialog status={closeStatus} onOpenChange={(open) => (!open ? setCloseStatus(null) : undefined)} tender={tender} onDone={onReload} t={t} locale={locale} />
      {convertOpen ? (
        <ValidateDialog
          open={convertOpen}
          onOpenChange={setConvertOpen}
          initial={{ clientId: tender.clientId, projectId: tender.projectId, title: cleanSubject(info?.subject) ?? tender.title, documentClientName: info?.clientName ?? null, documentSyndicName: info?.syndicName ?? null, senderClientId: tender.responseView?.info.senderClientId ?? null, senderName: tender.responseView?.info.senderName ?? null, senderEmail: tender.responseView?.info.senderEmail ?? null, senderPhone: tender.responseView?.info.senderPhone ?? null }}
          defaultVatRate={settings.vatRate || documentVatRate(info) || defaultVatRate}
          canViewProjects={canViewProjects}
          busy={busy === 'convert'}
          errors={convertErrors}
          onSubmit={(values) => void convert(values)}
        />
      ) : null}
    </div>
  );
}

/** « 2026-12-21 » (stored day) → « 21/12/2026 » in French, « 21/12/2026 » in English (dd/mm/yyyy, Luxembourg). */
function displayDay(day: string | null | undefined, locale: string): string {
  if (!day) return '';
  const date = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC' }).format(date);
}
