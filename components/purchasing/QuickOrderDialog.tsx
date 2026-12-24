'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Loader2Icon, ShoppingCartIcon } from 'lucide-react';
import { toast } from 'sonner';

import { SupplierCombobox } from '@/components/materials/pickers';
import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { MaterialItem } from '@/hooks/useMaterials';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { hasPack, packsToBase, suggestedRefill } from '@/lib/materials/packs';
import { formatQuantityWithUnit, parseQuantityText, toDecimalText } from '@/lib/materials/ui-format';

/**
 * Client spec 21 Dec 2026 §5.2/§5.3 « Commander » (known supplier → purchase order directly): the quantity suggested
 * brings the stock back to its minimum, rounded up to a full pack (pallet, roll…); delivered to the depot. Creates the
 * draft order (POST /api/purchase-orders) and opens it (submit / approve / send as usual).
 */
export function QuickOrderDialog({ material, onOpenChange }: { material: MaterialItem; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { locale } = useLocale();
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.stock.${key}`, vars);
  const packaging = hasPack(material.packaging) ? material.packaging : null;
  const suggested = suggestedRefill({ available: material.available, reorderLevel: material.reorderLevel, packaging });
  const unitInput: 'base' | 'pack' = packaging ? 'pack' : 'base';
  const initial = packaging ? suggested / packaging.contentQty : suggested;
  const [quantityText, setQuantityText] = useState(initial > 0 ? toDecimalText(initial, lang) : '');
  const [expected, setExpected] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Client report 24 Dec 2026 P3-21: an article without a usual supplier is ordered from the supplier chosen here.
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const supplierId = material.supplier?._id ?? picked?.id ?? null;
  const parsed = parseQuantityText(quantityText);
  const base = typeof parsed === 'number' ? (unitInput === 'pack' && packaging ? packsToBase(parsed, packaging) : parsed) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supplierId) {
      setErrors({ supplier: t('supplierRequired') });
      return;
    }
    if (!base || base <= 0) {
      setErrors({ quantity: translate(locale, 'materials.validation.invalidQuantity') });
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>('/api/purchase-orders', 'POST', {
      supplierId,
      lines: [{ materialId: material._id, quantity: base }],
      deliveryTarget: 'depot',
      ...(expected ? { expectedDeliveryDate: expected } : {}),
    });
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(Object.keys(fields).length ? { quantity: Object.values(fields)[0] } : { form: apiMessageText(locale, result.message) });
      return;
    }
    toast.success(translate(locale, 'purchaseOrders.ui.draftCreated', { number: result.data.item.number }));
    onOpenChange(false);
    router.push(`/purchase-orders/${result.data.item._id}`);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t('orderTitle', { name: material.name })} description={material.supplier ? t('orderDescription', { supplier: material.supplier.name }) : t('orderPickSupplier')} testId="materials-order-dialog">
      <form className="space-y-3" onSubmit={submit} noValidate>
        {material.supplier ? null : (
          <div className="space-y-1.5">
            <Label htmlFor="materials-order-supplier">{translate(locale, 'purchaseOrders.ui.supplier')}</Label>
            <SupplierCombobox inputId="materials-order-supplier" selected={picked} onSelect={setPicked} testId="materials-order-supplier" />
            {errors.supplier ? <p className="text-xs text-red-700 dark:text-red-300">{errors.supplier}</p> : null}
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="materials-order-quantity">{packaging ? t('quantityInPacks', { pack: packaging.label }) : t('quantityIn', { unit: material.unit })}</Label>
          <Input id="materials-order-quantity" inputMode="decimal" autoComplete="off" value={quantityText} onChange={(event) => setQuantityText(event.target.value)} aria-invalid={Boolean(errors.quantity)} data-testid="materials-order-quantity" />
          <p className="text-xs text-muted-foreground" aria-live="polite" data-testid="materials-order-base">
            {base !== null && packaging ? t('equals', { quantity: formatQuantityWithUnit(locale, base, material.unit) }) : null}
            {material.reorderLevel > 0 ? ` ${t('suggestedHint', { minimum: formatQuantityWithUnit(locale, material.reorderLevel, material.unit) })}` : null}
          </p>
          {errors.quantity ? <p className="text-xs text-red-700 dark:text-red-300">{errors.quantity}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="materials-order-expected">{translate(locale, 'purchaseOrders.ui.expectedDate')}</Label>
          <Input id="materials-order-expected" type="date" value={expected} onChange={(event) => setExpected(event.target.value)} />
        </div>
        <p className="text-xs text-muted-foreground">{t('orderToDepot')}</p>
        {errors.form ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            {errors.form}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {translate(locale, 'materials.ui.cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="materials-order-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <ShoppingCartIcon className="size-4" aria-hidden />}
            {t('orderSubmit')}
          </Button>
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
