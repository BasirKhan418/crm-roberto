'use client';

import { useState } from 'react';

import { Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { MaterialCombobox, type PickedMaterial } from '@/components/materials/pickers';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { PURCHASE_ORDER_NOTES_MAX } from '@/lib/materials/constants';
import { toDecimalText, toPriceText, normalizedPriceText } from '@/lib/materials/ui-format';
import { buildPoLinesBody, type PoLineDraft } from '@/lib/materials/ui-po';
import { PURCHASE_ORDER_ADDRESS_MAX, PURCHASE_ORDER_LINES_MAX, updatePurchaseOrderSchema } from '@/validators/purchase-order.schema';

let nextKey = 0;
const newKey = () => `line-${++nextKey}`;

function draftsOf(order: PurchaseOrderItem, locale: 'en' | 'fr'): PoLineDraft[] {
  return order.lines.map((line) => ({
    key: line._id,
    materialId: line.materialId,
    materialName: line.description,
    unit: line.unit,
    requirementId: line.requirementId,
    quantityText: toDecimalText(line.quantity, locale),
    unitPriceText: typeof line.unitPriceExclTax === 'number' ? toPriceText(line.unitPriceExclTax, locale) : '',
    vatRateText: toDecimalText(line.vatRate, locale),
  }));
}

/**
 * M06/F2: lines of a DRAFT purchase order (PATCH /api/purchase-orders/[id] replaces every line): material, decimal
 * quantity ("12,5" or "12.5"), unit price (only for users who may see costs, M06-D5) and VAT, plus the expected
 * delivery day, delivery address and notes. Totals are never computed here: they come back from the server after
 * saving (PoTotals). Validated with updatePurchaseOrderSchema; field errors are shown under their input.
 */
export function PoLinesEditor({
  order,
  canViewCost,
  onSaved,
  onDirtyChange,
}: {
  order: PurchaseOrderItem;
  canViewCost: boolean;
  onSaved: (order: PurchaseOrderItem) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const [rows, setRows] = useState<PoLineDraft[]>(() => draftsOf(order, locale));
  const [expected, setExpected] = useState(order.expectedDeliveryDate ?? '');
  const [address, setAddress] = useState(order.deliveryAddress ?? '');
  const [notes, setNotes] = useState(order.notes ?? '');
  const [adding, setAdding] = useState<PickedMaterial | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const touch = (update: () => void) => {
    update();
    onDirtyChange(true);
  };
  const setRow = (key: string, patch: Partial<PoLineDraft>) => touch(() => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row))));

  async function save() {
    setErrors({});
    setFormError(null);
    const built = buildPoLinesBody(rows, canViewCost);
    if (!built.ok) {
      setErrors(Object.fromEntries(Object.entries(built.errors).map(([field, key]) => [field, apiMessageText(locale, key)])));
      return;
    }
    const body = { lines: built.lines, expectedDeliveryDate: expected, deliveryAddress: address, notes };
    const check = updatePurchaseOrderSchema.safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = issue.path.join('.');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>(`/api/purchase-orders/${order._id}`, 'PATCH', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('linesSaved'));
    setRows(draftsOf(result.data.item, locale));
    onDirtyChange(false);
    onSaved(result.data.item);
  }

  const fieldError = (field: string) =>
    errors[field] ? (
      <p id={`po-${field.replace(/\./g, '-')}-error`} className="text-xs text-red-700 dark:text-red-300">
        {errors[field]}
      </p>
    ) : null;
  const describedBy = (field: string) => (errors[field] ? `po-${field.replace(/\./g, '-')}-error` : undefined);

  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="po-lines-title" data-testid="po-lines-editor">
      <h2 id="po-lines-title" className="text-base font-semibold">
        {t('linesTitle')}
      </h2>
      <ol className="space-y-3">
        {rows.map((row, index) => (
          <li key={row.key} className="space-y-2 rounded-xl border p-3" data-testid={`po-line-${index}`}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 text-sm font-semibold">
                <span className="text-muted-foreground">{index + 1}. </span>
                {row.materialName}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 sm:size-8"
                aria-label={t('removeLine', { name: row.materialName })}
                disabled={rows.length <= 1}
                onClick={() => touch(() => setRows((current) => current.filter((entry) => entry.key !== row.key)))}
                data-testid={`po-line-remove-${index}`}
              >
                <Trash2Icon className="size-4" aria-hidden />
              </Button>
            </div>
            {fieldError(`lines.${index}.materialId`)}
            <div className={`grid grid-cols-1 gap-2 ${canViewCost ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              <div className="space-y-1">
                <Label htmlFor={`po-line-qty-${index}`}>{t('quantityIn', { unit: row.unit })}</Label>
                <Input
                  id={`po-line-qty-${index}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={row.quantityText}
                  onChange={(event) => setRow(row.key, { quantityText: event.target.value })}
                  aria-invalid={Boolean(errors[`lines.${index}.quantity`])}
                  aria-describedby={describedBy(`lines.${index}.quantity`)}
                  data-testid={`po-line-qty-${index}`}
                />
                {fieldError(`lines.${index}.quantity`)}
              </div>
              {canViewCost ? (
                <div className="space-y-1">
                  <Label htmlFor={`po-line-price-${index}`}>{t('unitPrice')}</Label>
                  <Input
                    id={`po-line-price-${index}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={row.unitPriceText}
                    onChange={(event) => setRow(row.key, { unitPriceText: event.target.value })}
                    onBlur={(event) => setRow(row.key, { unitPriceText: normalizedPriceText(event.target.value, locale) })}
                    aria-invalid={Boolean(errors[`lines.${index}.unitPriceExclTax`])}
                    aria-describedby={describedBy(`lines.${index}.unitPriceExclTax`)}
                    data-testid={`po-line-price-${index}`}
                  />
                  {fieldError(`lines.${index}.unitPriceExclTax`)}
                </div>
              ) : null}
              <div className="space-y-1">
                <Label htmlFor={`po-line-vat-${index}`}>{t('vatRate')}</Label>
                <Input
                  id={`po-line-vat-${index}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={row.vatRateText}
                  onChange={(event) => setRow(row.key, { vatRateText: event.target.value })}
                  aria-invalid={Boolean(errors[`lines.${index}.vatRate`])}
                  aria-describedby={describedBy(`lines.${index}.vatRate`)}
                  data-testid={`po-line-vat-${index}`}
                />
                {fieldError(`lines.${index}.vatRate`)}
              </div>
            </div>
            {typeof order.lines.find((line) => line._id === row.key)?.totalExclTax === 'number' ? (
              <p className="text-xs text-muted-foreground">
                {t('lineTotalSaved')} <MoneyOrHidden euros={order.lines.find((line) => line._id === row.key)?.totalExclTax} />
              </p>
            ) : null}
          </li>
        ))}
      </ol>
      {fieldError('lines')}
      {rows.length < PURCHASE_ORDER_LINES_MAX ? (
        <div className="flex flex-col gap-2 rounded-xl border border-dashed p-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="po-add-line-material">{t('addLineMaterial')}</Label>
            <MaterialCombobox inputId="po-add-line-material" selected={adding} onSelect={setAdding} testId="po-add-line-material" />
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            disabled={!adding}
            onClick={() => {
              if (!adding) return;
              const material = adding;
              touch(() =>
                setRows((current) => [
                  ...current,
                  { key: newKey(), materialId: material._id, materialName: material.name, unit: material.unit, requirementId: null, quantityText: '', unitPriceText: '', vatRateText: '' },
                ])
              );
              setAdding(null);
            }}
            data-testid="po-add-line"
          >
            <PlusIcon className="size-4" aria-hidden />
            {t('addLine')}
          </Button>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="po-expected">{t('expectedDate')}</Label>
          <Input id="po-expected" type="date" value={expected} onChange={(event) => touch(() => setExpected(event.target.value))} aria-describedby={describedBy('expectedDeliveryDate')} data-testid="po-expected" />
          {fieldError('expectedDeliveryDate')}
        </div>
        <div className="space-y-1">
          <Label htmlFor="po-address">{t('deliveryAddress')}</Label>
          <Textarea id="po-address" rows={2} maxLength={PURCHASE_ORDER_ADDRESS_MAX} value={address} onChange={(event) => touch(() => setAddress(event.target.value))} aria-describedby={describedBy('deliveryAddress')} />
          {fieldError('deliveryAddress')}
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="po-notes">{t('notes')}</Label>
        <Textarea id="po-notes" rows={2} maxLength={PURCHASE_ORDER_NOTES_MAX} value={notes} onChange={(event) => touch(() => setNotes(event.target.value))} aria-describedby={describedBy('notes')} />
        {fieldError('notes')}
      </div>
      {!canViewCost ? <p className="text-xs text-muted-foreground">{t('pricesFromMaterial')}</p> : null}
      {formError ? (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" className="min-h-11 sm:min-h-9" disabled={saving} onClick={() => void save()} data-testid="po-lines-save">
          {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('saveLines')}
        </Button>
      </div>
    </section>
  );
}
