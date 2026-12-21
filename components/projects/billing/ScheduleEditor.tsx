'use client';

import { useState, type ReactNode } from 'react';

import { ArrowDownIcon, ArrowUpIcon, CalendarRangeIcon, FileTextIcon, Loader2Icon, PaperclipIcon, PlusIcon, SkipForwardIcon, Trash2Icon, WandSparklesIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { saveSchedule, skipScheduleEntry, type BankGuaranteeInput, type RetentionMode, type ScheduleEntryInput, type ScheduleEntryView, type ScheduleView } from '@/hooks/useProjectBilling';
import { formatDay } from '@/lib/business-center/format';
import { businessToday } from '@/lib/calendar/view';
import { centsText, decimalText, formatCents, formatPercent, parseEurosToCents, parsePercentText, parseVatRateText, schedulePercentTotal, type UiLocale } from '@/lib/construction/billing-ui';
import { monthlySituations, monthsBetween } from '@/lib/construction/monthly-schedule';
import { RETENTION_ADVISED_MAX_PERCENT, RETENTION_MAX_PERCENT, RETENTION_MONTHS_MAX, RETENTION_USUAL_PERCENT, retentionReleaseInfo } from '@/lib/construction/retention';
import { uploadDocumentFile } from '@/lib/documents/upload-document-client';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type EntryType = ScheduleEntryView['type'];
type EntryMode = ScheduleEntryView['mode'];

type Row = {
  key: string;
  _id?: string;
  type: EntryType;
  mode: EntryMode;
  valueText: string;
  label: string | null;
  plannedDate: string;
  status: ScheduleEntryView['status'];
  autoPropose: boolean;
};

const TYPES: EntryType[] = ['advance', 'progress', 'final', 'fixed'];

/** Modes allowed for a type (the API's scheduleEntrySchema rules). */
function modesOf(type: EntryType): EntryMode[] {
  if (type === 'progress' || type === 'final') return ['from_progress'];
  if (type === 'fixed') return ['fixed'];
  return ['percent', 'fixed'];
}

function rowsOf(schedule: ScheduleView, locale: UiLocale): Row[] {
  return schedule.entries.map((entry) => ({
    key: entry._id,
    _id: entry._id,
    type: entry.type,
    mode: entry.mode,
    valueText: entry.value === null ? '' : entry.mode === 'percent' ? decimalText(entry.value, locale) : centsText(entry.value, locale),
    label: entry.label,
    plannedDate: entry.plannedDate,
    status: entry.status,
    autoPropose: entry.autoPropose,
  }));
}

/** Parsed value of a row (percent, or cents for fixed); null for from_progress; undefined when invalid. */
function valueOf(row: Row): number | null | undefined {
  if (row.mode === 'from_progress') return null;
  const value = row.mode === 'percent' ? parsePercentText(row.valueText) : parseEurosToCents(row.valueText);
  return typeof value === 'number' && value > 0 ? value : undefined;
}

const editable = (row: Row) => row.status === 'planned' || row.status === 'proposed';

const STATUS_STYLES: Record<ScheduleEntryView['status'], string> = {
  planned: 'border-slate-300 bg-white text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100',
  proposed: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100',
  issued: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100',
  skipped: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
  closed: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
};

let rowCounter = 0;

/**
 * M07/F3: the invoicing schedule — entries (type, mode, value, planned date, status), add / remove / reorder planned
 * entries (moving a step swaps its planned date with its neighbour: the API keeps the steps in date order), the
 * total % of percentage advances, the advance-recovery mode, and "Review & issue" on proposed entries (opens the
 * wizard prefilled). Issued entries are read-only. Saving is one PUT; the schedule never issues an invoice itself.
 */
export function ScheduleEditor({
  projectId,
  schedule,
  locale,
  isMobile,
  canEdit,
  onSaved,
  onReview,
  invoiceNumbers = {},
}: {
  projectId: string;
  schedule: ScheduleView;
  locale: UiLocale;
  isMobile: boolean;
  canEdit: boolean;
  onSaved: () => void;
  onReview: (entry: ScheduleEntryView) => void;
  /** Client report 17 Dec 2026 (B5): invoice id → number, to link an issued step to its invoice. */
  invoiceNumbers?: Record<string, string>;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.schedule.${key}`, vars);
  const [initialRows] = useState(() => rowsOf(schedule, locale));
  const [rows, setRows] = useState<Row[]>(initialRows);
  const [recoveryMode, setRecoveryMode] = useState(schedule.advanceRecoveryMode);
  // Test report C6: retenue de garantie (percent of each progress / final invoice incl. VAT) and its planned release.
  const initialRetentionText = schedule.retentionPercent ? decimalText(schedule.retentionPercent, locale) : '';
  const [retentionText, setRetentionText] = useState(initialRetentionText);
  // Client spec 21 Dec 2026 §4.1: duration in months after the PV de réception, or a bank guarantee instead.
  const initialMonthsText = schedule.retentionMonths === null || schedule.retentionMonths === undefined ? '' : String(schedule.retentionMonths);
  const [monthsText, setMonthsText] = useState(initialMonthsText);
  const initialMode: RetentionMode = schedule.retentionMode === 'bank_guarantee' ? 'bank_guarantee' : 'retention';
  const [mode, setMode] = useState<RetentionMode>(initialMode);
  const initialGuarantee = {
    number: schedule.bankGuarantee?.number ?? '',
    bank: schedule.bankGuarantee?.bank ?? '',
    amountText: schedule.bankGuarantee?.amount ? centsText(schedule.bankGuarantee.amount, locale) : '',
    expiryDate: schedule.bankGuarantee?.expiryDate ?? '',
    documentId: schedule.bankGuarantee?.documentId ?? '',
    documentName: schedule.bankGuarantee?.documentName ?? '',
    documentUrl: schedule.bankGuarantee?.documentUrl ?? '',
  };
  const [guarantee, setGuarantee] = useState(initialGuarantee);
  const [uploading, setUploading] = useState(false);
  const [monthlyOpen, setMonthlyOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const today = businessToday();

  const comparable = (list: Row[]) => JSON.stringify(list.map((row) => [row._id ?? null, row.type, row.mode, row.valueText, row.label, row.plannedDate, row.status, row.autoPropose]));
  const dirty =
    recoveryMode !== schedule.advanceRecoveryMode ||
    retentionText !== initialRetentionText ||
    monthsText !== initialMonthsText ||
    mode !== initialMode ||
    JSON.stringify(guarantee) !== JSON.stringify(initialGuarantee) ||
    comparable(rows) !== comparable(initialRows);
  /** The typed retention: '' → 0; 0–RETENTION_MAX_PERCENT with 2 decimals; undefined when invalid. */
  const retentionValue = (): number | undefined => {
    const parsed = parseVatRateText(retentionText);
    if (parsed === null) return 0;
    return parsed !== undefined && parsed <= RETENTION_MAX_PERCENT ? parsed : undefined;
  };
  /** The typed duration: '' → null (no duration); whole months 0–RETENTION_MONTHS_MAX; undefined when invalid. */
  const monthsValue = (): number | null | undefined => {
    const text = monthsText.trim();
    if (!text) return null;
    const value = Number(text);
    return Number.isInteger(value) && value >= 0 && value <= RETENTION_MONTHS_MAX ? value : undefined;
  };
  const typedPercent = parseVatRateText(retentionText);
  const typedMonths = monthsValue();
  const release = retentionReleaseInfo({
    months: typedMonths === undefined ? null : typedMonths,
    receptionDay: schedule.receptionDate ?? null,
    legacyReleaseDay: schedule.retentionReleaseDate ?? null,
  });
  const percentTotal = schedulePercentTotal(rows.map((row) => ({ type: row.type, mode: row.mode, status: row.status, value: row.mode === 'percent' ? (parsePercentText(row.valueText) ?? 0) : null })));
  const byEntryId = new Map(schedule.entries.map((entry) => [entry._id, entry]));

  function update(key: string, patch: Partial<Row>) {
    setRows((current) =>
      current.map((row) => {
        if (row.key !== key) return row;
        const next = { ...row, ...patch };
        if (patch.type) {
          const modes = modesOf(patch.type);
          if (!modes.includes(next.mode)) next.mode = modes[0];
          if (next.mode === 'from_progress') next.valueText = '';
        }
        return next;
      })
    );
    setErrors({});
  }

  function move(index: number, delta: -1 | 1) {
    setRows((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length || !editable(current[index]) || !editable(current[target])) return current;
      const next = [...current];
      const a = next[index];
      const b = next[target];
      next[index] = { ...b, plannedDate: a.plannedDate };
      next[target] = { ...a, plannedDate: b.plannedDate };
      return next;
    });
  }

  function addRow() {
    rowCounter += 1;
    setRows((current) => [...current, { key: `new-${rowCounter}`, type: 'advance', mode: 'percent', valueText: '', label: null, plannedDate: today, status: 'planned', autoPropose: true }]);
  }

  /** §4.1: « Générer des situations mensuelles » — adds one situation per month (unsaved until « Enregistrer »). */
  function addMonthly(from: string, to: string): number {
    const situations = rows.filter((row) => row.type === 'progress' && row.status !== 'skipped');
    const generated = monthlySituations({
      from,
      to,
      existingSituations: situations.length,
      takenMonths: situations.map((row) => row.plannedDate.slice(0, 7)),
      locale,
    });
    if (generated.length === 0) return 0;
    setRows((current) => [
      ...current,
      ...generated.map((entry) => {
        rowCounter += 1;
        return { key: `new-${rowCounter}`, type: entry.type, mode: entry.mode, valueText: '', label: entry.label, plannedDate: entry.plannedDate, status: 'planned' as const, autoPropose: true };
      }),
    ]);
    setErrors({});
    return generated.length;
  }

  async function attachGuaranteeDocument(file: File | null) {
    if (!file) return;
    setUploading(true);
    const uploaded = await uploadDocumentFile({ file, name: t('guaranteeDocumentName', { number: guarantee.number || '' }).trim(), projectId });
    setUploading(false);
    if (!uploaded.ok) {
      toast.error(apiMessageText(locale, uploaded.message));
      return;
    }
    setGuarantee((current) => ({ ...current, documentId: uploaded.id, documentName: uploaded.name, documentUrl: uploaded.downloadUrl ?? '' }));
  }

  async function save() {
    setFormError(null);
    const nextErrors: Record<string, string> = {};
    const entries: ScheduleEntryInput[] = [];
    rows.forEach((row, index) => {
      const value = valueOf(row);
      if (value === undefined) nextErrors[`${row.key}.value`] = t('invalidValue', { n: index + 1 });
      if (!row.plannedDate) nextErrors[`${row.key}.plannedDate`] = t('invalidDate', { n: index + 1 });
      entries.push({ ...(row._id ? { _id: row._id } : {}), type: row.type, mode: row.mode, value: value ?? null, label: row.label, plannedDate: row.plannedDate, autoPropose: row.autoPropose });
    });
    const retentionPercent = retentionValue();
    if (retentionPercent === undefined) nextErrors.retention = t('retentionInvalid', { max: RETENTION_MAX_PERCENT });
    const retentionMonths = monthsValue();
    if (retentionMonths === undefined) nextErrors.retentionMonths = t('retentionMonthsInvalid', { max: RETENTION_MONTHS_MAX });
    let bankGuarantee: BankGuaranteeInput | undefined;
    if (mode === 'bank_guarantee') {
      const amount = guarantee.amountText.trim() ? parseEurosToCents(guarantee.amountText) : null;
      if (amount === undefined || (typeof amount === 'number' && amount < 0)) nextErrors.guaranteeAmount = t('guaranteeAmountInvalid');
      bankGuarantee = {
        number: guarantee.number.trim() || null,
        bank: guarantee.bank.trim() || null,
        amount: typeof amount === 'number' ? amount : null,
        expiryDate: guarantee.expiryDate || null,
        documentId: guarantee.documentId || null,
      };
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setSaving(true);
    const result = await saveSchedule(projectId, {
      advanceRecoveryMode: recoveryMode,
      retentionPercent: retentionPercent ?? 0,
      retentionMonths: retentionMonths ?? null,
      retentionMode: mode,
      ...(bankGuarantee ? { bankGuarantee } : {}),
      entries,
    });
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const mapped: Record<string, string> = {};
      for (const [field, message] of Object.entries(fields)) {
        const match = /^entries\.(\d+)\.?(\w+)?/.exec(field);
        const row = match ? rows[Number(match[1])] : undefined;
        if (row) mapped[`${row.key}.${match?.[2] === 'plannedDate' ? 'plannedDate' : 'value'}`] = message;
        else if (field === 'retentionPercent' || field === 'retentionReleaseDate') mapped.retention = message;
        else if (field === 'retentionMonths') mapped.retentionMonths = message;
        else if (field.startsWith('bankGuarantee')) mapped.guaranteeAmount = message;
      }
      setErrors(mapped);
      setFormError(Object.keys(mapped).length === 0 ? apiMessageText(locale, result.message) : null);
      return;
    }
    toast.success(t('saved'));
    onSaved();
  }

  async function skip(row: Row) {
    if (!row._id) return;
    const result = await skipScheduleEntry(projectId, row._id);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('skipped'));
    onSaved();
  }

  const statusBadge = (row: Row) => {
    const entry = row._id ? byEntryId.get(row._id) : undefined;
    // Client report 18 Dec 2026 (B5): « Facturée · FAC-2026-001 » on one line, the number linked to the invoice; a
    // step closed by the final invoice names that invoice.
    const invoiceId = row.status === 'issued' ? entry?.invoiceId ?? null : row.status === 'closed' ? entry?.closedByInvoiceId ?? null : null;
    const invoiceNumber = invoiceId
      ? (row.status === 'issued' ? entry?.invoiceNumber : entry?.closedByInvoiceNumber) ?? invoiceNumbers[invoiceId] ?? null
      : null;
    return (
      <span className="inline-flex items-center gap-x-1.5 whitespace-nowrap" data-testid={row._id ? `schedule-status-${row._id}` : undefined}>
        <Badge variant="outline" className={cn('h-auto', invoiceId ? 'whitespace-nowrap' : 'whitespace-normal', STATUS_STYLES[row.status])} data-status={row.status}>
          {t(`status.${row.status}`)}
        </Badge>
        {invoiceId ? (
          <>
            <span className="text-xs text-muted-foreground" aria-hidden>·</span>
            <a href={`/invoices/${invoiceId}`} className="whitespace-nowrap text-xs font-medium text-primary underline-offset-2 hover:underline" data-testid={`schedule-invoice-${row._id}`}>
              {invoiceNumber ? invoiceNumber /* same number as the billing table above */ : (locale === 'fr' ? 'Voir la facture' : 'View invoice')}
            </a>
          </>
        ) : null}
      </span>
    );
  };

  const valueDisplay = (row: Row) => {
    if (row.mode === 'from_progress') return t('noValue');
    const value = valueOf(row);
    if (value === undefined || value === null) return t('noValue');
    return row.mode === 'percent' ? formatPercent(locale, value) : formatCents(locale, value);
  };

  const errorOf = (key: string) =>
    errors[key] ? (
      <p id={`schedule-${key}-error`} className="text-xs text-red-700 dark:text-red-300">
        {errors[key]}
      </p>
    ) : null;

  const fields = (row: Row, index: number, stacked: boolean) => {
    const n = index + 1;
    const locked = !canEdit || !editable(row);
    const wrap = (children: ReactNode, label: string, id: string) =>
      stacked ? (
        <div className="space-y-1">
          <Label htmlFor={id} className="text-xs">
            {label}
          </Label>
          {children}
        </div>
      ) : (
        children
      );
    const typeId = `schedule-type-${row.key}`;
    const modeId = `schedule-mode-${row.key}`;
    const valueId = `schedule-value-${row.key}`;
    const dateId = `schedule-date-${row.key}`;
    const selectClass = 'h-10 w-full min-w-28 rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:bg-muted sm:h-9';
    // Client report B5: the step name signed on the quote (« Acompte à la commande ») stays visible under its type.
    const caption = row.label ? (
      <p className="mt-1 text-xs text-muted-foreground" data-testid={`schedule-label-${index}`}>
        {row.label}
      </p>
    ) : null;
    const typeControl = locked ? (
      <span>{t(`type.${row.type}`)}</span>
    ) : (
        wrap(
          <select id={typeId} className={selectClass} value={row.type} aria-label={stacked ? undefined : t('typeLabel', { n })} onChange={(event) => update(row.key, { type: event.target.value as EntryType })} data-testid={`schedule-type-${index}`}>
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`type.${type}`)}
              </option>
            ))}
          </select>,
          t('typeLabel', { n }),
          typeId
        )
      );
    return {
      type: (
        <>
          {typeControl}
          {caption}
        </>
      ),
      mode:
        locked || modesOf(row.type).length === 1 ? (
          <span>{t(`mode.${row.mode}`)}</span>
        ) : (
          wrap(
            <select id={modeId} className={selectClass} value={row.mode} aria-label={stacked ? undefined : t('modeLabel', { n })} onChange={(event) => update(row.key, { mode: event.target.value as EntryMode })} data-testid={`schedule-mode-${index}`}>
              {modesOf(row.type).map((mode) => (
                <option key={mode} value={mode}>
                  {t(`mode.${mode}`)}
                </option>
              ))}
            </select>,
            t('modeLabel', { n }),
            modeId
          )
        ),
      value:
        locked || row.mode === 'from_progress' ? (
          <span className="tabular-nums">{valueDisplay(row)}</span>
        ) : (
          <div className="space-y-1">
            {wrap(
              <Input
                id={valueId}
                inputMode="decimal"
                autoComplete="off"
                className="h-10 min-w-24 sm:h-9"
                value={row.valueText}
                aria-label={stacked ? undefined : t('valueLabel', { n })}
                aria-invalid={Boolean(errors[`${row.key}.value`])}
                aria-describedby={errors[`${row.key}.value`] ? `schedule-${row.key}.value-error` : undefined}
                onChange={(event) => update(row.key, { valueText: event.target.value })}
                data-testid={`schedule-value-${index}`}
              />,
              t('valueLabel', { n }),
              valueId
            )}
            {errorOf(`${row.key}.value`)}
          </div>
        ),
      date: locked ? (
        <span className="whitespace-nowrap">{formatDay(locale, row.plannedDate)}</span>
      ) : (
        <div className="space-y-1">
          {wrap(
            <Input
              id={dateId}
              type="date"
              className="h-10 min-w-36 sm:h-9"
              value={row.plannedDate}
              aria-label={stacked ? undefined : t('dateLabel', { n })}
              aria-invalid={Boolean(errors[`${row.key}.plannedDate`])}
              aria-describedby={errors[`${row.key}.plannedDate`] ? `schedule-${row.key}.plannedDate-error` : undefined}
              onChange={(event) => update(row.key, { plannedDate: event.target.value })}
              data-testid={`schedule-date-${index}`}
            />,
            t('dateLabel', { n }),
            dateId
          )}
          {errorOf(`${row.key}.plannedDate`)}
        </div>
      ),
    };
  };

  const actions = (row: Row, index: number) => {
    const n = index + 1;
    const entry = row._id ? byEntryId.get(row._id) : undefined;
    return (
      <div className="flex flex-wrap justify-end gap-1.5">
        {/* Client report 17 Dec 2026 (B5): any open step whose date has come can be reviewed and issued. */}
        {canEdit && entry && !dirty && (row.status === 'proposed' || (row.status === 'planned' && entry.plannedDate <= today)) ? (
          <Button type="button" size="sm" className="min-h-10 sm:min-h-8" onClick={() => onReview(entry)} aria-label={t('reviewAria', { n })} data-testid={`schedule-review-${row._id}`}>
            <WandSparklesIcon className="size-3.5" aria-hidden />
            {t('review')}
          </Button>
        ) : null}
        {canEdit && editable(row) && row._id && !dirty ? (
          <Button type="button" variant="outline" size="sm" className="min-h-10 sm:min-h-8" onClick={() => void skip(row)} aria-label={t('skipAria', { n })} data-testid={`schedule-skip-${row._id}`}>
            <SkipForwardIcon className="size-3.5" aria-hidden />
            {t('skip')}
          </Button>
        ) : null}
        {canEdit && editable(row) ? (
          <>
            <Button type="button" variant="ghost" size="icon" className="size-10 sm:size-8" onClick={() => move(index, -1)} disabled={index === 0 || !editable(rows[index - 1])} aria-label={t('moveUp', { n })}>
              <ArrowUpIcon className="size-4" aria-hidden />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-10 sm:size-8" onClick={() => move(index, 1)} disabled={index === rows.length - 1 || !editable(rows[index + 1])} aria-label={t('moveDown', { n })}>
              <ArrowDownIcon className="size-4" aria-hidden />
            </Button>
          </>
        ) : null}
        {canEdit && row.status !== 'issued' && row.status !== 'closed' ? (
          <Button type="button" variant="ghost" size="icon" className="size-10 text-red-700 sm:size-8 dark:text-red-300" onClick={() => setRows((current) => current.filter((entryRow) => entryRow.key !== row.key))} aria-label={t('remove', { n })} data-testid={`schedule-remove-${index}`}>
            <Trash2Icon className="size-4" aria-hidden />
          </Button>
        ) : null}
      </div>
    );
  };

  const over = percentTotal > 100;

  return (
    <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4" aria-labelledby="billing-schedule-title" data-testid="billing-schedule">
      <div className="space-y-1">
        <h2 id="billing-schedule-title" className="text-base font-semibold">
          {t('title')}
        </h2>
        <p className="text-xs text-muted-foreground">{t('description')}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="schedule-recovery">{t('recoveryLabel')}</Label>
          <select
            id="schedule-recovery"
            className="h-10 rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:bg-muted sm:h-9"
            value={recoveryMode}
            onChange={(event) => setRecoveryMode(event.target.value === 'final' ? 'final' : 'prorata')}
            disabled={!canEdit}
            data-testid="schedule-recovery-mode"
          >
            <option value="prorata">{t('recovery.prorata')}</option>
            <option value="final">{t('recovery.final')}</option>
          </select>
        </div>
        <p className={cn('rounded-md border px-2 py-1 text-xs font-medium', over ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200' : 'text-foreground')} data-testid="schedule-percent-total" data-over={over}>
          {t(over ? 'totalOver' : 'totalPercent', { percent: formatPercent(locale, percentTotal) })}
        </p>
      </div>

      {/* Client spec 21 Dec 2026 §4.1: retenue de garantie (% libre + durée en mois après le PV) or a bank guarantee. */}
      <fieldset className="space-y-3 rounded-lg border p-3" data-testid="schedule-retention-block">
        <legend className="px-1 text-sm font-semibold">{t('retentionTitle')}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('retentionTitle')}>
          {(['retention', 'bank_guarantee'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              disabled={!canEdit}
              onClick={() => {
                setMode(value);
                setErrors({});
              }}
              className={cn(
                'min-h-10 rounded-md border px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed sm:min-h-9',
                mode === value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'
              )}
              data-testid={`schedule-retention-mode-${value}`}
            >
              {t(`retentionMode.${value}`)}
            </button>
          ))}
        </div>

        {mode === 'retention' ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="schedule-retention">{t('retentionLabel')}</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="schedule-retention"
                    inputMode="decimal"
                    autoComplete="off"
                    className="h-10 w-20 sm:h-9"
                    placeholder="0"
                    value={retentionText}
                    onChange={(event) => {
                      setRetentionText(event.target.value);
                      setErrors({});
                    }}
                    disabled={!canEdit}
                    aria-invalid={Boolean(errors.retention)}
                    aria-describedby={errors.retention ? 'schedule-retention-error' : 'schedule-retention-hint'}
                    data-testid="schedule-retention-percent"
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-retention-months">{t('retentionMonthsLabel')}</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="schedule-retention-months"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={RETENTION_MONTHS_MAX}
                    step={1}
                    className="h-10 w-24 sm:h-9"
                    placeholder="12"
                    value={monthsText}
                    onChange={(event) => {
                      setMonthsText(event.target.value);
                      setErrors({});
                    }}
                    disabled={!canEdit}
                    aria-invalid={Boolean(errors.retentionMonths)}
                    data-testid="schedule-retention-months"
                  />
                  <span className="text-sm text-muted-foreground">{t('monthsUnit')}</span>
                </div>
              </div>
            </div>
            <p className="text-sm" data-testid="schedule-retention-release-info">
              {release.basis === 'reception' && release.releaseDay
                ? t('releaseFromReception', { date: formatDay(locale, release.releaseDay), pvDate: formatDay(locale, schedule.receptionDate ?? ''), months: typedMonths ?? 0 })
                : release.basis === 'awaitingReception'
                  ? t('releaseAwaitingReception', { months: typedMonths ?? 0 })
                  : release.basis === 'fixedDate' && release.releaseDay
                    ? t('releaseFixedDate', { date: formatDay(locale, release.releaseDay) })
                    : t('releaseNone')}
            </p>
            {typeof typedPercent === 'number' && typedPercent > RETENTION_ADVISED_MAX_PERCENT ? (
              <p className="text-xs text-amber-800 dark:text-amber-200" role="note" data-testid="schedule-retention-advice">
                {t('retentionAboveAdvised', { max: RETENTION_ADVISED_MAX_PERCENT })}
              </p>
            ) : null}
            {errors.retention ? (
              <p id="schedule-retention-error" className="text-xs text-red-700 dark:text-red-300" role="alert">
                {errors.retention}
              </p>
            ) : (
              <p id="schedule-retention-hint" className="text-xs text-muted-foreground">
                {t('retentionHint', { usual: RETENTION_USUAL_PERCENT })}
              </p>
            )}
            {errors.retentionMonths ? (
              <p className="text-xs text-red-700 dark:text-red-300" role="alert">
                {errors.retentionMonths}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2" data-testid="schedule-bank-guarantee">
            <p className="text-xs text-muted-foreground">{t('guaranteeHint')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="schedule-guarantee-number">{t('guaranteeNumber')}</Label>
                <Input id="schedule-guarantee-number" className="h-10 sm:h-9" maxLength={120} value={guarantee.number} disabled={!canEdit} onChange={(event) => setGuarantee((current) => ({ ...current, number: event.target.value }))} data-testid="schedule-guarantee-number" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-guarantee-bank">{t('guaranteeBank')}</Label>
                <Input id="schedule-guarantee-bank" className="h-10 sm:h-9" maxLength={200} value={guarantee.bank} disabled={!canEdit} onChange={(event) => setGuarantee((current) => ({ ...current, bank: event.target.value }))} data-testid="schedule-guarantee-bank" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-guarantee-amount">{t('guaranteeAmount')}</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="schedule-guarantee-amount"
                    inputMode="decimal"
                    className="h-10 sm:h-9"
                    value={guarantee.amountText}
                    disabled={!canEdit}
                    aria-invalid={Boolean(errors.guaranteeAmount)}
                    onChange={(event) => {
                      setGuarantee((current) => ({ ...current, amountText: event.target.value }));
                      setErrors({});
                    }}
                    data-testid="schedule-guarantee-amount"
                  />
                  <span className="text-sm text-muted-foreground">€</span>
                </div>
                {errors.guaranteeAmount ? <p className="text-xs text-red-700 dark:text-red-300">{errors.guaranteeAmount}</p> : null}
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-guarantee-expiry">{t('guaranteeExpiry')}</Label>
                <Input id="schedule-guarantee-expiry" type="date" className="h-10 sm:h-9" value={guarantee.expiryDate} disabled={!canEdit} onChange={(event) => setGuarantee((current) => ({ ...current, expiryDate: event.target.value }))} data-testid="schedule-guarantee-expiry" />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {guarantee.documentId && guarantee.documentUrl ? (
                <a href={guarantee.documentUrl} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline" data-testid="schedule-guarantee-document">
                  <FileTextIcon className="size-4" aria-hidden />
                  {guarantee.documentName || t('guaranteeDocument')}
                </a>
              ) : (
                <span className="text-sm text-muted-foreground">{t('guaranteeNoDocument')}</span>
              )}
              {canEdit ? (
                <label className={cn('inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted sm:min-h-9', uploading && 'pointer-events-none opacity-60')}>
                  {uploading ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PaperclipIcon className="size-4" aria-hidden />}
                  {guarantee.documentId ? t('guaranteeReplaceDocument') : t('guaranteeAttachDocument')}
                  <input
                    type="file"
                    className="sr-only"
                    accept="application/pdf,image/*"
                    onChange={(event) => {
                      void attachGuaranteeDocument(event.target.files?.[0] ?? null);
                      event.target.value = '';
                    }}
                    data-testid="schedule-guarantee-file"
                  />
                </label>
              ) : null}
            </div>
          </div>
        )}
      </fieldset>

      {rows.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : isMobile ? (
        <ol className="space-y-3">
          {rows.map((row, index) => {
            const cells = fields(row, index, true);
            return (
              <li key={row.key} className="space-y-2 rounded-xl border p-3" data-testid={`schedule-entry-${index}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{t('stepN', { n: index + 1 })}</span>
                  {statusBadge(row)}
                </div>
                <div className="grid grid-cols-1 gap-2 text-sm">
                  {cells.type}
                  {cells.mode}
                  {cells.value}
                  {cells.date}
                </div>
                {actions(row, index)}
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="overflow-x-auto rounded-lg border" role="region" aria-label={t('region')} tabIndex={0}>
          <Table className="text-sm">
            <TableHeader>
              <TableRow>
                <TableHead>{t('colStep')}</TableHead>
                <TableHead>{t('colType')}</TableHead>
                <TableHead>{t('colMode')}</TableHead>
                <TableHead>{t('colValue')}</TableHead>
                <TableHead>{t('colDate')}</TableHead>
                <TableHead>{t('colStatus')}</TableHead>
                <TableHead className="text-right">{t('colActions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => {
                const cells = fields(row, index, false);
                return (
                  <TableRow key={row.key} data-testid={`schedule-entry-${index}`}>
                    <TableCell className="align-top">{index + 1}</TableCell>
                    <TableCell className="align-top">{cells.type}</TableCell>
                    <TableCell className="align-top">{cells.mode}</TableCell>
                    <TableCell className="align-top">{cells.value}</TableCell>
                    <TableCell className="align-top">{cells.date}</TableCell>
                    <TableCell className="align-top">{statusBadge(row)}</TableCell>
                    <TableCell className="align-top">{actions(row, index)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {formError ? (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="schedule-error">
          {formError}
        </p>
      ) : null}

      {canEdit ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={addRow} data-testid="schedule-add-entry">
              <PlusIcon className="size-4" aria-hidden />
              {t('add')}
            </Button>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setMonthlyOpen(true)} data-testid="schedule-monthly-open">
              <CalendarRangeIcon className="size-4" aria-hidden />
              {t('monthly.open')}
            </Button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            {dirty ? (
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 sm:min-h-9"
                onClick={() => {
                  setRows(initialRows);
                  setRecoveryMode(schedule.advanceRecoveryMode);
                  setRetentionText(initialRetentionText);
                  setMonthsText(initialMonthsText);
                  setMode(initialMode);
                  setGuarantee(initialGuarantee);
                  setErrors({});
                  setFormError(null);
                }}
                disabled={saving}
              >
                {t('discard')}
              </Button>
            ) : null}
            <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => void save()} disabled={!dirty || saving} data-testid="schedule-save">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {saving ? t('saving') : t('save')}
            </Button>
          </div>
        </div>
      ) : null}
      <MonthlySituationsDialog
        key={monthlyOpen ? 'open' : 'closed'}
        open={monthlyOpen}
        onOpenChange={setMonthlyOpen}
        currentMonth={today.slice(0, 7)}
        locale={locale}
        onGenerate={(from, to) => {
          const added = addMonthly(from, to);
          if (added > 0) {
            toast.success(t('monthly.added', { count: added }));
            setMonthlyOpen(false);
          }
          return added;
        }}
      />
    </section>
  );
}

/** §4.1 « Générer des situations mensuelles du mois X au mois Y ». */
function MonthlySituationsDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentMonth: string;
  locale: UiLocale;
  onGenerate: (from: string, to: string) => number;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(props.locale, `billing.ui.schedule.${key}`, vars);
  const [from, setFrom] = useState(props.currentMonth);
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const count = from && to ? monthsBetween(from, to).length : 0;

  function submit() {
    if (!from || !to || from < props.currentMonth) return setError(t('monthly.invalidRange'));
    if (count === 0) return setError(t('monthly.invalidRange'));
    const added = props.onGenerate(from, to);
    if (added === 0) setError(t('monthly.nothingToAdd'));
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <DialogContent className="sm:max-w-md" data-testid="schedule-monthly-dialog">
        <DialogHeader>
          <DialogTitle>{t('monthly.title')}</DialogTitle>
          <DialogDescription>{t('monthly.description')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="schedule-monthly-from">{t('monthly.from')}</Label>
            <Input id="schedule-monthly-from" type="month" min={props.currentMonth} value={from} onChange={(event) => { setFrom(event.target.value); setError(null); }} className="h-10" data-testid="schedule-monthly-from" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="schedule-monthly-to">{t('monthly.to')}</Label>
            <Input id="schedule-monthly-to" type="month" min={from || props.currentMonth} value={to} onChange={(event) => { setTo(event.target.value); setError(null); }} className="h-10" data-testid="schedule-monthly-to" />
          </div>
        </div>
        {count > 0 && !error ? <p className="text-sm text-muted-foreground" data-testid="schedule-monthly-count">{t('monthly.count', { count })}</p> : null}
        {error ? <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="schedule-monthly-error">{error}</p> : null}
        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => props.onOpenChange(false)}>
            {t('monthly.cancel')}
          </Button>
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={submit} data-testid="schedule-monthly-submit">
            {t('monthly.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
