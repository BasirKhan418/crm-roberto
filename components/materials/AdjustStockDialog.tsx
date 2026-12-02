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
import { formatQuantityWithUnit, parseSignedQuantityText } from '@/lib/materials/ui-format';
import { roundQty } from '@/lib/money';
import { adjustStockSchema } from '@/validators/material.schema';

/**
 * M06/F1: inventory correction (POST /api/materials/[id]/adjust, materials:manage): a signed quantity ("+12,5" adds,
 * "-3" removes) and a required reason. Shows the resulting stock on hand before confirming; below 0 or below the
 * reserved stock the API answers 409 (shown inline).
 */
export function AdjustStockDialog({ material, onOpenChange, onDone }: { material: MaterialItem; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const [quantityText, setQuantityText] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const parsed = parseSignedQuantityText(quantityText);
  const nextOnHand = typeof parsed === 'number' ? roundQty(material.stockOnHand + parsed) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const body = { quantity: typeof parsed === 'number' ? parsed : quantityText, reason };
    const check = adjustStockSchema.safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest(`/api/materials/${material._id}/adjust`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('adjusted', { name: material.name }));
    onDone();
    onOpenChange(false);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t('adjustTitle', { name: material.name })} description={t('adjustDescription')} testId="materials-adjust-dialog">
      <form className="space-y-3" onSubmit={submit} noValidate>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('onHand')}</dt>
            <dd className="font-semibold">{formatQuantityWithUnit(locale, material.stockOnHand, material.unit)}</dd>
          </div>
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('reserved')}</dt>
            <dd className="font-semibold">{formatQuantityWithUnit(locale, material.stockReserved, material.unit)}</dd>
          </div>
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('afterAdjustment')}</dt>
            <dd className="font-semibold" aria-live="polite" data-testid="materials-adjust-result">
              {nextOnHand === null ? '–' : formatQuantityWithUnit(locale, nextOnHand, material.unit)}
            </dd>
          </div>
        </dl>
        <div className="space-y-1.5">
          <Label htmlFor="materials-adjust-quantity">{t('adjustQuantity', { unit: material.unit })}</Label>
          <Input
            id="materials-adjust-quantity"
            inputMode="decimal"
            autoComplete="off"
            placeholder={t('adjustQuantityPlaceholder')}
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
              {t('adjustQuantityHint')}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="materials-adjust-reason">{t('adjustReason')}</Label>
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
            {t('adjustSubmit')}
          </Button>
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
