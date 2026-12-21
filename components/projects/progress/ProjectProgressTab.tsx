'use client';

import { useMemo, useState } from 'react';

import { ClipboardListIcon, HistoryIcon, Loader2Icon, MegaphoneIcon } from 'lucide-react';
import { toast } from 'sonner';

import { CentsOrHidden, formatDateTime } from '@/components/projects/amendments/amendment-shared';
import { ReportExtraWorkPanel, type ExtraWorkPrefill } from '@/components/projects/amendments/ReportExtraWorkPanel';
import { ProgressEntryPanel } from '@/components/projects/progress/ProgressEntryPanel';
import { ProgressHistoryPanel } from '@/components/projects/progress/ProgressHistoryPanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiMessageText } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { notifyProjectMediaChanged } from '@/hooks/useProjectMedia';
import { recordProgressBatch, useProjectProgress } from '@/hooks/useProjectProgress';
import { batchEntries, batchErrorWorkItem, checkProgressInput, defaultInputMode, groupProgressItems, progressFigures, type ProgressSummaryRow } from '@/lib/construction/ui-progress';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { formatQuantity, formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';
import { batchProgressSchema } from '@/validators/progress.schema';

/**
 * M07/F1: project "Progress" tab, mobile first. GET …/progress/summary?include=settings: work items grouped
 * by section; each row shows number, description, unit, contract quantity, a progress bar with its text
 * ("45 %" + "54 / 120 m²") and the last update. Tap → the record drawer; "History" → the item's history drawer.
 * "End of day": an editable % column for every active item and ONE save (POST …/progress/batch, all-or-nothing) with
 * a sticky save bar. Managers (projectFinancials:view) also see the value columns — only when the API sends them;
 * technicians never get money from the API, so nothing is rendered for them.
 */
/** `locked`: a cancelled chantier (client report I4): history stays readable, nothing new is recorded. */
export function ProjectProgressTab({ projectId, locked = false }: { projectId: string; locked?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `progress.ui.${key}`, vars);
  const { user } = useAuthMe();
  const can = (moduleKey: 'progress' | 'amendments', action: 'create') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canRecord = !locked && can('progress', 'create');
  const canReport = !locked && can('amendments', 'create');
  const { data, isLoading, error, mutate } = useProjectProgress(projectId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [batch, setBatch] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // Client spec 21 Dec 2026 §3.1: an overrun opens the report pre-filled with the line and the extra quantity.
  const [reportPrefill, setReportPrefill] = useState<ExtraWorkPrefill | null>(null);
  const openReport = (item: ProgressSummaryRow | null, extraQuantity: number | null) => {
    setReportPrefill(item ? { description: [item.number, item.description].filter(Boolean).join(' '), unit: item.unit, quantity: extraQuantity && extraQuantity > 0 ? extraQuantity : null, workItemId: item._id, unitPriceExclTax: contractUnitPrice(item) } : null);
    setReportOpen(true);
  };

  const items = useMemo(() => data?.items ?? [], [data]);
  const groups = useMemo(() => groupProgressItems(items), [items]);
  const byId = useMemo(() => new Map(items.map((item) => [item._id, item])), [items]);
  const allowOverrun = data?.settings?.allowProgressOverrun === true;

  if (error && !data) {
    return (
      <div className="space-y-2" data-testid="project-progress-tab">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()} data-testid="progress-retry">
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (isLoading && !data) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')} data-testid="project-progress-tab">
        <Skeleton className="h-16 w-full rounded-lg" />
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-24 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  const totals = data?.totals;
  const reportButton = canReport ? (
    <Button type="button" variant="outline" className="min-h-11" onClick={() => openReport(null, null)} data-testid="progress-report-extra">
      <MegaphoneIcon className="size-4" aria-hidden />
      {t('reportExtraWork')}
    </Button>
  ) : null;

  return (
    <div className="space-y-4" data-testid="project-progress-tab" data-project-id={projectId}>
      {groups.length === 0 ? (
        <>
          <EmptyState message={t('empty')} />
          {reportButton ? <div className="flex justify-center">{reportButton}</div> : null}
        </>
      ) : (
        <>
          <section className="space-y-3 rounded-lg border p-3" aria-label={t('overall')} data-testid="progress-overall">
            <ProgressLine percent={totals?.percentComplete ?? 0} label={t('overall')} text={t('percentComplete', { percent: formatQuantity(locale, totals?.percentComplete ?? 0) })} />
            {totals?.CT !== undefined || totals?.W !== undefined ? (
              <dl className="grid grid-cols-2 gap-2 text-sm" aria-label={t('totalsLabel')} data-testid="progress-totals-money">
                <div>
                  <dt className="text-muted-foreground">{t('totalContract')}</dt>
                  <dd className="font-medium">
                    <CentsOrHidden cents={totals?.CT} locale={locale} />
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('totalCompleted')}</dt>
                  <dd className="font-medium">
                    <CentsOrHidden cents={totals?.W} locale={locale} />
                  </dd>
                </div>
              </dl>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {canRecord && !batch ? (
                <Button type="button" className="min-h-11" onClick={() => setBatch(true)} data-testid="progress-batch-start">
                  <ClipboardListIcon className="size-4" aria-hidden />
                  {t('batchStart')}
                </Button>
              ) : null}
              {reportButton}
            </div>
          </section>

          {batch ? (
            <BatchForm
              projectId={projectId}
              items={groups.flatMap((group) => group.items)}
              allowOverrun={allowOverrun}
              onLeave={() => setBatch(false)}
              onSaved={() => {
                void mutate();
                setBatch(false);
              }}
              onReportExtraWork={canReport ? (item, extra) => openReport(item, extra) : null}
            />
          ) : (
            <section className="space-y-4" aria-label={t('regionLabel')}>
              {groups.map((group) => (
                <div key={group.key} className="space-y-2" data-testid={`progress-group-${group.key}`}>
                  <h3 className="text-sm font-semibold">{group.title ? [group.number, group.title].filter(Boolean).join(' ') : t('otherWork')}</h3>
                  <ul className="space-y-2">
                    {group.items.map((item) => (
                      <ProgressRow
                        key={item._id}
                        item={item}
                        locale={locale}
                        canRecord={canRecord}
                        onOpen={() => setSelectedId(item._id)}
                        onHistory={() => setHistoryId(item._id)}
                        onReportOverrun={canReport ? () => openReport(item, Math.max(0, item.completedQuantity - item.contractQuantity)) : null}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      <ProgressEntryPanel
        projectId={projectId}
        item={selectedId ? (byId.get(selectedId) ?? null) : null}
        allowOverrun={allowOverrun}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        onSaved={() => {
          setSelectedId(null);
          void mutate();
          notifyProjectMediaChanged(projectId);
        }}
        onReportExtraWork={
          canReport
            ? (item, extraQuantity) => {
                setSelectedId(null);
                openReport(item, extraQuantity);
              }
            : null
        }
      />
      <ProgressHistoryPanel
        projectId={projectId}
        item={historyId ? (byId.get(historyId) ?? null) : null}
        onOpenChange={(open) => {
          if (!open) setHistoryId(null);
        }}
      />
      {canReport ? <ReportExtraWorkPanel open={reportOpen} onOpenChange={setReportOpen} projectId={projectId} prefill={reportPrefill} onReported={() => notifyProjectMediaChanged(projectId)} /> : null}
    </div>
  );
}

/** The contract unit price of a line (cents), when the caller may see prices; null otherwise. */
function contractUnitPrice(item: ProgressSummaryRow): number | null {
  if (typeof item.contractValue !== 'number' || item.contractQuantity <= 0) return null;
  return Math.round(item.contractValue / item.contractQuantity);
}

function ProgressLine({ percent, label, text }: { percent: number; label: string; text: string }) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="font-semibold tabular-nums">{text}</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={clamped} aria-valuetext={text} aria-label={label}>
        <div className={cn('h-full rounded-full', percent > 100 ? 'bg-amber-600' : 'bg-emerald-600')} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

function ProgressRow({
  item,
  locale,
  canRecord,
  onOpen,
  onHistory,
  onReportOverrun,
}: {
  item: ProgressSummaryRow;
  locale: TranslationLocale;
  canRecord: boolean;
  onOpen: () => void;
  onHistory: () => void;
  onReportOverrun: (() => void) | null;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `progress.ui.${key}`, vars);
  const removed = item.status === 'removed';
  const name = [item.number, item.description].filter(Boolean).join(' ');
  const percentText = `${formatQuantity(locale, item.completedPercent)} %`;
  // Client spec 21 Dec 2026 §3.1: « Prévu 120 m² · Fait à ce jour 30 m² · Reste 90 m² · 25 % » — a lump sum in %.
  const figures = progressFigures(item);
  const qty = (value: number) => formatQuantityWithUnit(locale, value, item.unit);
  const quantityText = figures.lumpSum
    ? t('lumpSumLine', { percent: percentText })
    : t('figuresLine', { planned: qty(figures.planned), done: qty(figures.done), remaining: qty(figures.remaining), percent: percentText });
  const hasMoney = item.contractValue !== undefined || item.completedValue !== undefined || item.notInvoicedValue !== undefined;

  const main = (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium break-words">{name}</span>
        {item.source === 'amendment' ? (
          <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-900">
            {t('fromAmendment')}
          </Badge>
        ) : null}
        {removed ? (
          <Badge variant="outline" className="border-slate-300 text-slate-700">
            {t('removed')}
          </Badge>
        ) : null}
      </span>
      <span className="mt-2 flex items-center gap-2">
        <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, item.completedPercent))} aria-valuetext={`${percentText} · ${quantityText}`} aria-label={name}>
          <span className={cn('block h-full rounded-full', item.completedPercent > 100 ? 'bg-amber-600' : 'bg-emerald-600')} style={{ width: `${Math.max(0, Math.min(100, item.completedPercent))}%` }} />
        </span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{percentText}</span>
      </span>
      <span className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground tabular-nums" data-testid={`progress-figures-${item._id}`}>
          {quantityText}
        </span>
        <span>{item.lastProgressAt ? t('lastUpdate', { date: formatDateTime(locale, item.lastProgressAt) }) : t('noUpdate')}</span>
      </span>
    </>
  );

  return (
    <li className={cn('rounded-lg border', removed && 'border-dashed')} data-status={item.status}>
      {canRecord && !removed ? (
        <button type="button" className="block w-full rounded-t-lg p-3 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none" onClick={onOpen} data-testid={`progress-item-${item._id}`}>
          {main}
        </button>
      ) : (
        <div className="p-3" data-testid={`progress-item-${item._id}`}>
          {main}
        </div>
      )}
      {figures.overrun ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100" role="status" data-testid={`progress-overrun-${item._id}`}>
          <span className="font-medium">{t('overrunDone', { done: qty(figures.done), planned: qty(figures.planned) })}</span>
          {onReportOverrun ? (
            <Button type="button" variant="outline" size="sm" className="min-h-11 bg-white dark:bg-transparent" onClick={onReportOverrun} data-testid={`progress-overrun-report-${item._id}`}>
              {t('reportExtraWork')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5">
        {hasMoney ? (
          <dl className="grid flex-1 grid-cols-3 gap-2 text-xs" data-testid={`progress-money-${item._id}`}>
            <div>
              <dt className="text-muted-foreground">{t('contractValue')}</dt>
              <dd className="font-medium">
                <CentsOrHidden cents={item.contractValue} locale={locale} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('completedValue')}</dt>
              <dd className="font-medium">
                <CentsOrHidden cents={item.completedValue} locale={locale} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('notInvoicedValue')}</dt>
              <dd className="font-medium">
                <CentsOrHidden cents={item.notInvoicedValue} locale={locale} />
              </dd>
            </div>
          </dl>
        ) : (
          <span />
        )}
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={onHistory} aria-label={t('historyOf', { number: item.number ?? '', description: item.description })} data-testid={`progress-history-${item._id}`}>
          <HistoryIcon className="size-4" aria-hidden />
          {t('history')}
        </Button>
      </div>
    </li>
  );
}

function BatchForm({
  projectId,
  items,
  allowOverrun,
  onLeave,
  onSaved,
  onReportExtraWork,
}: {
  projectId: string;
  items: ProgressSummaryRow[];
  allowOverrun: boolean;
  onLeave: () => void;
  onSaved: () => void;
  onReportExtraWork: ((item: ProgressSummaryRow, extraQuantity: number) => void) | null;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `progress.ui.${key}`, vars);
  const active = items.filter((item) => item.status !== 'removed');
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const rows = active.map((item) => ({
    item,
    // Client spec 21 Dec 2026 §3.1: today's quantity for a measured line, % for a lump sum.
    mode: defaultInputMode(item),
    check: checkProgressInput({ mode: defaultInputMode(item), text: values[item._id] ?? '', contractQuantity: item.contractQuantity, completedQuantity: item.completedQuantity, invoicedQuantity: item.invoicedQuantity, allowOverrun }),
    // Client spec 21 Dec 2026 §3.1 (browser re-test 22 Dec): when overruns are not allowed, the line still says how
    // much that would make (« 110 m² réalisés pour 100 prévus ») and offers to report the extra work, pre-filled.
    blockedOverrun: (() => {
      if (allowOverrun) return null;
      const probe = checkProgressInput({ mode: defaultInputMode(item), text: values[item._id] ?? '', contractQuantity: item.contractQuantity, completedQuantity: item.completedQuantity, invoicedQuantity: item.invoicedQuantity, allowOverrun: true });
      return probe.state === 'ok' && probe.overrun ? probe.cumulativeQuantity : null;
    })(),
  }));
  const { entries, invalidIds } = batchEntries(rows.map((row) => ({ workItemId: row.item._id, check: row.check })));
  const canSave = entries.length > 0 && invalidIds.length === 0 && !saving;

  async function save() {
    if (!canSave) return;
    const body = { entries, note: note.trim() || null };
    const parsed = batchProgressSchema.safeParse(body);
    if (!parsed.success) {
      setFailure(apiMessageText(locale, parsed.error.issues[0]?.message));
      return;
    }
    setSaving(true);
    setFailure(null);
    setFailedId(null);
    const result = await recordProgressBatch(projectId, body);
    setSaving(false);
    if (!result.ok) {
      const first = result.errors?.[0];
      setFailedId(batchErrorWorkItem(first?.field, entries));
      const message = apiMessageText(locale, first?.message ?? result.message);
      setFailure(message);
      toast.error(`${t('batchFailed')} ${message}`);
      return;
    }
    toast.success(entries.length === 1 ? t('batchSavedOne') : t('batchSaved', { count: entries.length }));
    onSaved();
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="space-y-3"
      noValidate
      data-testid="progress-batch-form"
    >
      <div className="space-y-1">
        <h3 className="text-base font-semibold">{t('batchTitle')}</h3>
        <p className="text-sm text-muted-foreground">{t('batchHint')}</p>
      </div>
      <ul className="space-y-2" aria-label={t('batchRegion')}>
        {rows.map(({ item, mode, check, blockedOverrun }) => {
          const inputId = `progress-batch-${item._id}`;
          const invalid = check.state === 'invalid' || failedId === item._id;
          const message =
            check.state === 'invalid'
              ? translate(locale, check.messageKey, { quantity: formatQuantityWithUnit(locale, check.messageKey === 'progress.ui.belowInvoiced' ? item.invoicedQuantity : item.contractQuantity, item.unit) })
              : failedId === item._id
                ? failure
                : null;
          return (
            <li key={item._id} className={cn('grid grid-cols-[1fr_8rem] items-center gap-3 rounded-lg border p-3', invalid && 'border-destructive')} data-testid={`progress-batch-row-${item._id}`}>
              <div className="min-w-0">
                <Label htmlFor={inputId} className="block font-medium break-words">
                  {t(mode === 'today' ? 'batchInputToday' : 'batchInput', { number: item.number ?? '', description: item.description })}
                </Label>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {mode === 'today'
                    ? t('figuresLine', {
                        planned: formatQuantityWithUnit(locale, item.contractQuantity, item.unit),
                        done: formatQuantityWithUnit(locale, item.completedQuantity, item.unit),
                        remaining: formatQuantityWithUnit(locale, Math.max(0, item.contractQuantity - item.completedQuantity), item.unit),
                        percent: `${formatQuantity(locale, item.completedPercent)} %`,
                      })
                    : t('lumpSumLine', { percent: `${formatQuantity(locale, item.completedPercent)} %` })}
                </p>
                {check.state === 'ok' && mode === 'today' ? (
                  <p className="text-xs text-emerald-800 tabular-nums dark:text-emerald-200">{t('afterSave', { done: formatQuantityWithUnit(locale, check.cumulativeQuantity, item.unit), remaining: formatQuantityWithUnit(locale, Math.max(0, item.contractQuantity - check.cumulativeQuantity), item.unit), percent: formatQuantity(locale, check.cumulativePercent) })}</p>
                ) : null}
                {item.invoicedQuantity > 0 ? <p className="text-xs text-muted-foreground">{t('alreadyInvoiced', { quantity: formatQuantityWithUnit(locale, item.invoicedQuantity, item.unit) })}</p> : null}
                {check.state === 'ok' && check.overrun ? <p className="text-xs text-amber-900">{t('overrunDone', { done: formatQuantityWithUnit(locale, check.cumulativeQuantity, item.unit), planned: formatQuantityWithUnit(locale, item.contractQuantity, item.unit) })}</p> : null}
                {blockedOverrun !== null ? (
                  <p className="text-xs font-medium text-destructive tabular-nums" data-testid={`progress-batch-overrun-${item._id}`}>
                    {t('overrunDone', { done: formatQuantityWithUnit(locale, blockedOverrun, item.unit), planned: formatQuantityWithUnit(locale, item.contractQuantity, item.unit) })}
                  </p>
                ) : null}
                {message ? (
                  <p id={`${inputId}-error`} className="text-xs text-destructive" role="alert">
                    {message}
                  </p>
                ) : null}
                {blockedOverrun !== null && onReportExtraWork ? (
                  <Button type="button" variant="outline" size="sm" className="mt-1 min-h-11" onClick={() => onReportExtraWork(item, blockedOverrun - item.contractQuantity)} data-testid={`progress-batch-overrun-report-${item._id}`}>
                    {t('reportExtraWork')}
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                <Input
                  id={inputId}
                  inputMode="decimal"
                  autoComplete="off"
                  className="min-h-12 text-right text-lg"
                  placeholder={mode === 'today' ? '0' : formatQuantity(locale, item.completedPercent)}
                  value={values[item._id] ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFailedId(null);
                    setValues((current) => ({ ...current, [item._id]: value }));
                  }}
                  aria-invalid={invalid}
                  aria-describedby={message ? `${inputId}-error` : undefined}
                  data-testid={`progress-batch-input-${item._id}`}
                />
                <span aria-hidden className="min-w-6 text-sm text-muted-foreground">
                  {mode === 'today' ? (item.unit ?? '') : '%'}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="space-y-1.5">
        <Label htmlFor="progress-batch-note">{t('batchNote')}</Label>
        <Textarea id="progress-batch-note" rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 border-t bg-background px-1 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:flex-row sm:justify-end" data-testid="progress-batch-bar">
        <Button type="button" variant="outline" className="min-h-12" onClick={onLeave} data-testid="progress-batch-leave">
          {t('batchLeave')}
        </Button>
        <Button type="submit" className="min-h-12" disabled={!canSave} data-testid="progress-batch-save">
          {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {saving ? t('saving') : entries.length === 1 ? t('batchSaveOne') : entries.length > 0 ? t('batchSave', { count: entries.length }) : t('batchNothing')}
        </Button>
      </div>
    </form>
  );
}
