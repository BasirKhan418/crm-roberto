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
import type { RequirementItem } from '@/hooks/useMaterialRequirements';
import { translate } from '@/lib/i18n/messages';
import { STOCK_MOVEMENT_NOTE_MAX } from '@/lib/materials/constants';
import { displayUnit, formatQuantityWithUnit, parseQuantityText, suggestedConsumeQty, suggestedReserveQty, toDecimalText } from '@/lib/materials/ui-format';
import { consumeSchema, releaseSchema, reserveSchema } from '@/validators/material.schema';

import type { RequirementStockAction } from '@/lib/materials/ui-access';

const SCHEMAS = { reserve: reserveSchema, release: releaseSchema, consume: consumeSchema } as const;

/**
 * M06/F1: Reserve / Release / Consume one requirement (POST …/material-requirements/[reqId]/<action>). The quantity
 * input is keypad-friendly (inputMode decimal) and accepts "12,5" and "12.5"; it is validated with the API's schema.
 * Not enough stock / reservation → the API's 409 message is shown inline.
 */
export function RequirementQuantityDialog({
  projectId,
  requirement,
  action,
  onOpenChange,
  onDone,
}: {
  projectId: string;
  requirement: RequirementItem;
  action: RequirementStockAction;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const unit = displayUnit(requirement.material?.unit);
  const name = requirement.material?.name ?? t('unknownMaterial');
  const initial = action === 'reserve' ? suggestedReserveQty(requirement) : action === 'release' ? requirement.reservedQty : suggestedConsumeQty(requirement);
  const [quantityText, setQuantityText] = useState(initial > 0 ? toDecimalText(initial, locale) : '');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const parsed = parseQuantityText(quantityText);
    const quantity = typeof parsed === 'number' ? parsed : parsed === null ? undefined : quantityText;
    const body: Record<string, unknown> = action === 'reserve' && quantity === undefined ? {} : { quantity: quantity ?? '' };
    if (action === 'consume' && note.trim()) body.note = note;
    const check = SCHEMAS[action].safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = String(issue.path[0] ?? 'quantity');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/material-requirements/${requirement._id}/${action}`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t(`done.${action}`, { name }));
    onDone();
    onOpenChange(false);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t(`actionTitle.${action}`, { name })} description={t(`actionDescription.${action}`)} testId={`req-${action}-dialog`}>
      <form className="space-y-3" onSubmit={submit} noValidate>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('progress.requiredQty')}</dt>
            <dd className="font-semibold">{formatQuantityWithUnit(locale, requirement.requiredQty, unit)}</dd>
          </div>
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('progress.reservedQty')}</dt>
            <dd className="font-semibold">{formatQuantityWithUnit(locale, requirement.reservedQty, unit)}</dd>
          </div>
          <div className="rounded-lg border p-2">
            <dt className="text-xs text-muted-foreground">{t('freeStock')}</dt>
            <dd className="font-semibold">{formatQuantityWithUnit(locale, requirement.available, unit)}</dd>
          </div>
        </dl>
        <div className="space-y-1.5">
          <Label htmlFor="req-action-quantity">{t('quantityIn', { unit }).replace(/\s*\(\)$/, '')}</Label>
          <Input
            id="req-action-quantity"
            inputMode="decimal"
            autoComplete="off"
            value={quantityText}
            onChange={(event) => setQuantityText(event.target.value)}
            aria-invalid={Boolean(errors.quantity)}
            aria-describedby={errors.quantity ? 'req-action-quantity-error' : 'req-action-quantity-hint'}
            data-testid="req-action-quantity"
          />
          {errors.quantity ? (
            <p id="req-action-quantity-error" className="text-xs text-red-700 dark:text-red-300">
              {errors.quantity}
            </p>
          ) : (
            <p id="req-action-quantity-hint" className="text-xs text-muted-foreground">
              {action === 'reserve' ? t('reserveHint') : t('decimalHint')}
            </p>
          )}
        </div>
        {action === 'consume' ? (
          <div className="space-y-1.5">
            <Label htmlFor="req-action-note">{t('noteOptional')}</Label>
            <Textarea id="req-action-note" rows={2} maxLength={STOCK_MOVEMENT_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} aria-describedby={errors.note ? 'req-action-note-error' : undefined} />
            {errors.note ? (
              <p id="req-action-note-error" className="text-xs text-red-700 dark:text-red-300">
                {errors.note}
              </p>
            ) : null}
          </div>
        ) : null}
        {formError ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="req-action-error">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="req-action-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t(`actions.${action}`)}
          </Button>
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
