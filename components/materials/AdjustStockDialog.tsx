'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { MaterialItem } from '@/hooks/useMaterials';
import { translate } from '@/lib/i18n/messages';
import { STOCK_MOVEMENT_NOTE_MAX } from '@/lib/materials/constants';
import { formatPackBreakdown, hasPack, packsToBase, quantityWithUnit } from '@/lib/materials/packs';
import { parseQuantityText, parseSignedQuantityText } from '@/lib/materials/ui-format';
import { roundQty } from '@/lib/money';
import { adjustStockSchema, receiveStockSchema } from '@/validators/material.schema';

/**
 * Client spec 21 Dec 2026 §5.2: `mode="receive"` is the stock entry (« Entrée : 3 palettes → 72 pièces »): a positive
 * quantity typed in the base unit or in packs (POST /api/materials/[id]/receive, materials:edit), the result shown
 * as « 50 tubes · 2 palettes + 2 tubes ». The correction below also accepts packs.
 *
 * M06/F1: inventory correction (POST /api/materials/[id]/adjust, materials:manage): a signed quantity ("+12,5" adds,
 * "-3" removes) and a required reason. Shows the resulting stock on hand before confirming; below 0 or below the
 * reserved stock the API answers 409 (shown inline).
 */
export function AdjustStockDialog({ material, mode = 'adjust', onOpenChange, onDone }: { material: MaterialItem; mode?: 'adjust' | 'receive'; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const { locale } = useLocale();
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const p = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.stock.${key}`, vars);
  const receive = mode === 'receive';
  const packaging = hasPack(material.packaging) ? material.packaging : null;
  const [unitInput, setUnitInput] = useState<'base' | 'pack'>(receive && packaging ? 'pack' : 'base');
  const [quantityText, setQuantityText] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const parsed = receive ? parseQuantityText(quantityText) : parseSignedQuantityText(quantityText);
  const baseDelta = typeof parsed === 'number' ? (unitInput === 'pack' && packaging ? packsToBase(parsed, packaging) : parsed) : null;
  const nextOnHand = baseDelta !== null ? roundQty(material.stockOnHand + baseDelta) : null;
  const quantityLabel = unitInput === 'pack' && packaging ? p('quantityInPacks', { pack: packaging.label }) : t('adjustQuantity', { unit: material.unit });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const quantity = typeof parsed === 'number' ? parsed : quantityText;
    const check = receive
      ? receiveStockSchema.safeParse({ quantity, unitInput, note: reason || undefined })
      : adjustStockSchema.safeParse({ quantity, unitInput, reason });
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const raw = String(issue.path[0] ?? '');
        const field = raw === 'note' ? 'reason' : raw;
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest(`/api/materials/${material._id}/${receive ? 'receive' : 'adjust'}`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(receive ? p('received', { name: material.name, stock: formatPackBreakdown(nextOnHand ?? material.stockOnHand, material.unit, packaging, lang) }) : t('adjusted', { name: material.name }));
    onDone();
    onOpenChange(false);
  }

  return (
    <StateDialog
      open
      onOpenChange={onOpenChange}
      title={receive ? p('receiveTitle', { name: material.name }) : t('adjustTitle', { name: material.name })}
      description={receive ? p('receiveDescription') : t('adjustDescription')}
      testId={receive ? 'materials-receive-dialog' : 'materials-adjust-dialog'}
      initialFocusSelector="#materials-adjust-quantity"
    >
      <form className="space-y-3" onSubmit={submit} noValidate>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('onHand')}</dt>
            <dd className="font-semibold">{quantityWithUnit(material.stockOnHand, material.unit, lang)}</dd>
          </div>
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('reserved')}</dt>
            <dd className="font-semibold">{quantityWithUnit(material.stockReserved, material.unit, lang)}</dd>
          </div>
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('afterAdjustment')}</dt>
            <dd className="font-semibold" aria-live="polite" data-testid="materials-adjust-result">
              {nextOnHand === null ? '–' : packaging ? formatPackBreakdown(nextOnHand, material.unit, packaging, lang) : quantityWithUnit(nextOnHand, material.unit, lang)}
            </dd>
          </div>
        </dl>
        {packaging ? (
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={p('unitChoice')} data-testid="materials-unit-input">
            {(['pack', 'base'] as const).map((value) => (
              <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${unitInput === value ? 'border-primary bg-primary/5 font-medium' : ''}`}>
                <input type="radio" name="materials-unit-input" value={value} checked={unitInput === value} onChange={() => setUnitInput(value)} data-testid={`materials-unit-input-${value}`} />
                {value === 'pack' ? p('inPacks', { pack: packaging.label, content: quantityWithUnit(packaging.contentQty, material.unit, lang) }) : p('inBase', { unit: material.unit })}
              </label>
            ))}
          </div>
        ) : null}
        {unitInput === 'pack' && packaging && baseDelta !== null ? (
          <p className="text-sm font-medium" aria-live="polite" data-testid="materials-pack-conversion">
            {p('conversion', { quantity: quantityText, pack: packaging.label, base: quantityWithUnit(Math.abs(baseDelta), material.unit, lang) })}
          </p>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="materials-adjust-quantity">{quantityLabel}</Label>
          <Input
            id="materials-adjust-quantity"
            inputMode="decimal"
            autoComplete="off"
            placeholder={receive ? '' : t('adjustQuantityPlaceholder')}
            value={quantityText}
            onChange={(event) => setQuantityText(event.target.value)}
            aria-invalid={Boolean(errors.quantity)}
            aria-describedby={errors.quantity ? 'materials-adjust-quantity-error' : 'materials-adjust-quantity-hint'}
            data-testid="materials-adjust-quantity"
          />
          {errors.quantity ? (
            <p id="materials-adjust-quantity-error" className="text-xs text-red-700 dark:text-red-300">
              {errors.quantity}
            </p>
          ) : (
            <p id="materials-adjust-quantity-hint" className="text-xs text-muted-foreground">
              {receive ? p('receiveHint') : t('adjustQuantityHint')}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="materials-adjust-reason">{receive ? p('receiveNote') : t('adjustReason')}</Label>
          <Textarea
            id="materials-adjust-reason"
            rows={2}
            maxLength={STOCK_MOVEMENT_NOTE_MAX}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? 'materials-adjust-reason-error' : undefined}
            data-testid="materials-adjust-reason"
          />
          {errors.reason ? (
            <p id="materials-adjust-reason-error" className="text-xs text-red-700 dark:text-red-300">
              {errors.reason}
            </p>
          ) : null}
        </div>
        {formError ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="materials-adjust-error">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="materials-adjust-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {receive ? p('receiveSubmit') : t('adjustSubmit')}
          </Button>
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
