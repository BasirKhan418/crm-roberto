'use client';

import { useState } from 'react';

import { ImageIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { MediaUploader } from '@/components/projects/media/MediaUploader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { recordProgress } from '@/hooks/useProjectProgress';
import { QUICK_PERCENTS, checkProgressInput, defaultInputMode, isLumpSum, type ProgressInputMode, type ProgressSummaryRow } from '@/lib/construction/ui-progress';
import { unitText } from '@/lib/units/display';
import { translate } from '@/lib/i18n/messages';
import { formatQuantity, formatQuantityWithUnit, toDecimalText } from '@/lib/materials/ui-format';
import { cn } from '@/lib/utils';
import { recordProgressSchema } from '@/validators/progress.schema';

/**
 * M07/F1: the "record progress" bottom drawer (side sheet on desktop) of one work item. Segmented control
 * % | Quantity, a decimal input (inputMode decimal, "12,5" accepted), quick 25 / 50 / 75 / 100 %, the invoiced
 * quantity as a lower bound, an overrun warning (company allows it) or a block with the explanation (it does not),
 * an optional note and photos (M06 uploader; the created media are attached). POST …/work-items/[id]/progress.
 * The checks mirror the server (normaliseProgress); the server re-validates every save.
 */
export function ProgressEntryPanel({
  projectId,
  item,
  allowOverrun,
  onOpenChange,
  onSaved,
  onReportExtraWork,
}: {
  projectId: string;
  item: ProgressSummaryRow | null;
  allowOverrun: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  /** Client spec 21 Dec 2026 §3.1: the overrun opens the extra-work report for this line (pre-filled). */
  onReportExtraWork: ((item: ProgressSummaryRow, extraQuantity: number | null) => void) | null;
}) {
  const { locale } = useLocale();
  const title = translate(locale, 'progress.ui.recordTitle');
  return (
    <ResponsivePanel open={Boolean(item)} onOpenChange={onOpenChange} title={title} description={item ? [item.number, item.description].filter(Boolean).join(' ') : undefined} testId="progress-drawer">
      {item ? <EntryForm key={item._id} projectId={projectId} item={item} allowOverrun={allowOverrun} onSaved={onSaved} onReportExtraWork={onReportExtraWork} /> : null}
    </ResponsivePanel>
  );
}

function EntryForm({ projectId, item, allowOverrun, onSaved, onReportExtraWork }: { projectId: string; item: ProgressSummaryRow; allowOverrun: boolean; onSaved: () => void; onReportExtraWork: ((item: ProgressSummaryRow, extraQuantity: number | null) => void) | null }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `progress.ui.${key}`, vars);
  // Client spec 21 Dec 2026 §3.1: « + quantité du jour » by default; a lump-sum line in %.
  const lumpSum = isLumpSum(item.unit, item.contractQuantity);
  const modes: ProgressInputMode[] = lumpSum ? ['percent'] : ['today', 'quantity', 'percent'];
  const [mode, setMode] = useState<ProgressInputMode>(() => defaultInputMode(item));
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [showUploader, setShowUploader] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const unit = unitText(item.unit);
  const qty = (value: number) => formatQuantityWithUnit(locale, value, item.unit);
  const check = checkProgressInput({ mode, text, contractQuantity: item.contractQuantity, completedQuantity: item.completedQuantity, invoicedQuantity: item.invoicedQuantity, allowOverrun });
  const checkMessage = check.state === 'invalid' ? translate(locale, check.messageKey, { quantity: check.messageKey === 'progress.ui.belowInvoiced' ? qty(item.invoicedQuantity) : qty(item.contractQuantity) }) : null;
  const errorText = serverError ?? checkMessage;
  const overrunBlocked = check.state === 'invalid' && check.messageKey === 'progress.ui.overrunBlocked';

  function switchMode(next: ProgressInputMode) {
    if (next === mode) return;
    setServerError(null);
    // Keep the typed amount meaningful: convert the current valid value to the other mode.
    if (check.state === 'ok') {
      const converted = next === 'percent' ? check.cumulativePercent : next === 'quantity' ? check.cumulativeQuantity : Math.max(0, check.cumulativeQuantity - item.completedQuantity);
      setText(toDecimalText(converted, locale));
    }
    setMode(next);
  }

  async function save() {
    if (check.state !== 'ok') return;
    const body = { mode: check.send.mode, value: check.send.value, note: note.trim() || null, ...(mediaIds.length > 0 ? { mediaIds } : {}) };
    const parsed = recordProgressSchema.safeParse(body);
    if (!parsed.success) {
      setServerError(apiMessageText(locale, parsed.error.issues[0]?.message));
      return;
    }
    setSaving(true);
    setServerError(null);
    const result = await recordProgress(projectId, item._id, body);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setServerError(Object.values(fields)[0] ?? apiMessageText(locale, result.message, 'common.genericErrorRefresh'));
      return;
    }
    toast.success(result.data.entry.overrun ? t('savedOverrun') : t('saved'));
    onSaved();
  }

  return (
    <div className="space-y-4 pt-2">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-4"
        noValidate
        data-testid="progress-entry-form"
      >
        <p className="text-sm text-muted-foreground" data-testid="progress-drawer-current">
          {t('current', { percent: formatQuantity(locale, item.completedPercent), quantity: `${qty(item.completedQuantity)} / ${qty(item.contractQuantity)}` })}
        </p>
        <div className="space-y-1.5">
          <span id="progress-mode-label" className="text-sm font-medium">
            {t('modeLabel')}
          </span>
          <div role="group" aria-labelledby="progress-mode-label" className={cn('grid gap-1 rounded-lg border bg-muted p-1', modes.length === 3 ? 'grid-cols-3' : 'grid-cols-1')}>
            {modes.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => switchMode(value)}
                className={cn('min-h-11 rounded-md text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none', mode === value ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-background text-foreground hover:bg-accent')}
                data-testid={`progress-mode-${value}`}
              >
                {value === 'percent' ? t('modePercent') : value === 'today' ? t('modeToday') : t('modeTotal')}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="progress-drawer-input">
            {mode === 'percent' ? t('valuePercent') : mode === 'today' ? (unit ? t('valueToday', { unit }) : t('valueTodayNoUnit')) : unit ? t('valueQuantity', { unit }) : t('valueQuantityNoUnit')}
          </Label>
          <Input
            id="progress-drawer-input"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            className="min-h-12 text-lg"
            value={text}
            onChange={(event) => {
              setServerError(null);
              setText(event.target.value);
            }}
            aria-invalid={Boolean(errorText)}
            aria-describedby={['progress-drawer-hints', errorText ? 'progress-drawer-error' : null].filter(Boolean).join(' ')}
            data-testid="progress-drawer-input"
          />
          <div id="progress-drawer-hints" className="space-y-1">
            {item.invoicedQuantity > 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="progress-drawer-invoiced">
                {t('alreadyInvoiced', { quantity: qty(item.invoicedQuantity) })}
              </p>
            ) : null}
            {check.state === 'ok' && mode !== 'percent' ? (
              <p className="text-sm text-muted-foreground tabular-nums" data-testid="progress-drawer-after">
                {t('afterSave', { done: qty(check.cumulativeQuantity), remaining: qty(Math.max(0, item.contractQuantity - check.cumulativeQuantity)), percent: formatQuantity(locale, check.cumulativePercent) })}
              </p>
            ) : null}
            {check.state === 'ok' && check.overrun ? (
              <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="progress-drawer-overrun-warning">
                <p className="font-medium">{t('overrunDone', { done: qty(check.cumulativeQuantity), planned: qty(item.contractQuantity) })}</p>
                <p>{t('overrunWarning', { quantity: qty(item.contractQuantity) })}</p>
                {onReportExtraWork ? (
                  <Button type="button" variant="outline" size="sm" className="min-h-11 bg-white" onClick={() => onReportExtraWork(item, Math.max(0, check.cumulativeQuantity - item.contractQuantity))} data-testid="progress-drawer-overrun-report">
                    {t('reportExtraWork')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          {errorText ? (
            <div id="progress-drawer-error" className="space-y-2" role="alert">
              <p className="text-sm text-destructive" data-testid="progress-drawer-error">
                {errorText}
              </p>
              {overrunBlocked && onReportExtraWork ? (
                <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => onReportExtraWork(item, null)} data-testid="progress-drawer-report-extra">
                  {t('reportExtraWork')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <span id="progress-quick-label" className="text-sm font-medium">
            {t('quickValues')}
          </span>
          <div role="group" aria-labelledby="progress-quick-label" className="grid grid-cols-4 gap-2">
            {QUICK_PERCENTS.map((percent) => (
              <Button
                key={percent}
                type="button"
                variant="outline"
                className="min-h-12"
                onClick={() => {
                  setServerError(null);
                  setMode('percent');
                  setText(String(percent));
                }}
                data-testid={`progress-quick-${percent}`}
              >
                {percent} %
              </Button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="progress-drawer-note">{t('note')}</Label>
          <Textarea id="progress-drawer-note" rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} data-testid="progress-drawer-note" />
        </div>
        <Button type="submit" className="min-h-12 w-full" disabled={saving || check.state !== 'ok'} data-testid="progress-save">
          {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {saving ? t('saving') : t('save')}
        </Button>
      </form>

      <section className="space-y-2 border-t pt-3" aria-label={t('attachPhoto')}>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setShowUploader((value) => !value)} aria-expanded={showUploader} data-testid="progress-drawer-photo-toggle">
            <ImageIcon className="size-4" aria-hidden />
            {showUploader ? t('hidePhoto') : t('attachPhoto')}
          </Button>
          {mediaIds.length > 0 ? (
            <span className="text-sm text-muted-foreground" data-testid="progress-drawer-photo-count">
              {t('photosAttached', { count: mediaIds.length })}
            </span>
          ) : null}
        </div>
        {showUploader ? <MediaUploader projectId={projectId} onUploaded={(ids) => setMediaIds((current) => [...new Set([...current, ...ids])])} onDone={() => setShowUploader(false)} /> : null}
      </section>
    </div>
  );
}
