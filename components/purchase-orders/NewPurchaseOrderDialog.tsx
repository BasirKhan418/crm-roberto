'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { MaterialCombobox, SupplierCombobox, type PickedMaterial } from '@/components/materials/pickers';
import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { OrderWarnings } from '@/components/purchasing/OrderWarnings';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ProjectSelect, useCanPickProject } from '@/components/projects/ProjectSelect';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useDeliveryPreview, type PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { purchaseOrdersUiAccess } from '@/lib/materials/ui-access';
import { parseQuantityText } from '@/lib/materials/ui-format';
import { canValidateAndSend } from '@/lib/materials/ui-po';
import { createPurchaseOrderSchema, PURCHASE_ORDER_ADDRESS_MAX } from '@/validators/purchase-order.schema';

/**
 * M06/F2: a new draft purchase order (POST /api/purchase-orders, purchaseOrders:create) with its supplier, a first line
 * and the expected delivery day; the detail page then completes the lines. Prices default to the material's purchase
 * price server-side. Validated with the API's createPurchaseOrderSchema.
 */
export function NewPurchaseOrderDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const [supplier, setSupplier] = useState<{ id: string; label: string } | null>(null);
  const [material, setMaterial] = useState<PickedMaterial | null>(null);
  const [quantityText, setQuantityText] = useState('');
  const [expected, setExpected] = useState('');
  // Test report v3 I6: the chantier and where to deliver (empty = the chantier's site address, filled by the server).
  const canPickProject = useCanPickProject();
  const [projectId, setProjectId] = useState('');
  // Client report 27 Dec 2026 UX-20: null = the usual address, shown prefilled; a text = typed for this order.
  const [typedAddress, setTypedAddress] = useState<string | null>(null);
  // Client spec 21 Dec 2026 §5.4: « Livrer à » the depot (company address) or the site (address + site lead).
  const [target, setTarget] = useState<'depot' | 'project'>('depot');
  const effectiveTarget = projectId ? target : 'depot';
  const { preview, error: previewError } = useDeliveryPreview(projectId);
  const delivery = preview ? (effectiveTarget === 'project' ? preview.project : preview.depot) : null;
  const usualAddress = delivery?.address ?? '';
  const address = typedAddress ?? usualAddress;
  const addressChanged = typedAddress !== null && typedAddress.trim() !== usualAddress.trim();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'draft' | 'finalise' | null>(null);
  // Client report 27 Dec 2026 UX-21: who may approve goes straight on to « Valider et envoyer » (recipients, warnings).
  const { user } = useAuthMe();
  const canFinalise = canValidateAndSend({ status: 'draft', hasReceipts: false, submittedById: null, userId: user?.id ?? null, role: user?.role ?? null, rights: purchaseOrdersUiAccess(user) });

  async function save(then: 'draft' | 'finalise') {
    setErrors({});
    setFormError(null);
    const parsed = parseQuantityText(quantityText);
    const body = {
      supplierId: supplier?.id ?? '',
      lines: [{ materialId: material?._id ?? '', quantity: typeof parsed === 'number' ? parsed : quantityText }],
      expectedDeliveryDate: expected,
      projectId: projectId || null,
      // Untouched or emptied: the server takes the usual address itself.
      deliveryAddress: addressChanged ? address : '',
      deliveryTarget: effectiveTarget,
    };
    const check = createPurchaseOrderSchema.safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = issue.path.join('.');
        const key = field === 'supplierId' ? 'purchaseOrders.ui.supplierRequired' : field === 'lines.0.materialId' ? 'materials.ui.materialRequired' : issue.message;
        if (!next[field]) next[field] = apiMessageText(locale, key);
      }
      setErrors(next);
      return;
    }
    setSaving(then);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>('/api/purchase-orders', 'POST', check.data);
    setSaving(null);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('draftCreated', { number: result.data.item.number }));
    onOpenChange(false);
    router.push(`/purchase-orders/${result.data.item._id}${then === 'finalise' ? '?finalise=1' : ''}`);
  }

  const error = (field: string, id: string) =>
    errors[field] ? (
      <p id={id} className="text-xs text-red-700 dark:text-red-300">
        {errors[field]}
      </p>
    ) : null;

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t('newTitle')} description={t('newDescription')} testId="po-new-dialog" className="sm:max-w-lg">
      <form
        className="space-y-3"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save('draft');
        }}
        noValidate
      >
        <div className="space-y-1.5">
          <Label htmlFor="po-new-supplier">{t('supplier')}</Label>
          <SupplierCombobox inputId="po-new-supplier" selected={supplier} onSelect={(picked) => setSupplier(picked ? { id: picked.id, label: picked.label } : null)} testId="po-new-supplier" />
          {error('supplierId', 'po-new-supplier-error')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="po-new-material">{t('material')}</Label>
          <MaterialCombobox inputId="po-new-material" selected={material} onSelect={setMaterial} invalid={Boolean(errors['lines.0.materialId'])} describedBy={errors['lines.0.materialId'] ? 'po-new-material-error' : undefined} testId="po-new-material" />
          {error('lines.0.materialId', 'po-new-material-error')}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="po-new-quantity">{material ? t('quantityIn', { unit: material.unit }) : t('quantity')}</Label>
            <Input
              id="po-new-quantity"
              inputMode="decimal"
              autoComplete="off"
              value={quantityText}
              onChange={(event) => setQuantityText(event.target.value)}
              aria-invalid={Boolean(errors['lines.0.quantity'])}
              aria-describedby={errors['lines.0.quantity'] ? 'po-new-quantity-error' : undefined}
              data-testid="po-new-quantity"
            />
            {error('lines.0.quantity', 'po-new-quantity-error')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="po-new-expected">{t('expectedDate')}</Label>
            <Input id="po-new-expected" type="date" value={expected} onChange={(event) => setExpected(event.target.value)} aria-describedby={errors.expectedDeliveryDate ? 'po-new-expected-error' : undefined} />
            {error('expectedDeliveryDate', 'po-new-expected-error')}
          </div>
        </div>
        {canPickProject ? (
          <div className="space-y-1.5">
            <Label htmlFor="po-new-project">{t('project')}</Label>
            <ProjectSelect
              id="po-new-project"
              value={projectId}
              onChange={(value) => {
                setProjectId(value);
                // A site picked: deliver to the site by default (the user can still choose the depot).
                setTarget(value ? 'project' : 'depot');
              }}
              noneLabel={t('noProject')}
              testId="po-new-project"
            />
            {error('projectId', 'po-new-project-error')}
          </div>
        ) : null}
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{translate(locale, 'purchasing.delivery.deliverTo')}</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" data-testid="po-new-target">
            {(['depot', 'project'] as const).map((value) => (
              <label
                key={value}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${effectiveTarget === value ? 'border-primary bg-primary/5 font-medium' : ''} ${value === 'project' && !projectId ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                <input
                  type="radio"
                  name="po-new-target"
                  value={value}
                  checked={effectiveTarget === value}
                  disabled={value === 'project' && !projectId}
                  onChange={() => setTarget(value)}
                  data-testid={`po-new-target-${value}`}
                />
                {translate(locale, value === 'depot' ? 'purchasing.delivery.depot' : 'purchasing.delivery.site')}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{translate(locale, effectiveTarget === 'depot' ? 'purchasing.delivery.depotHint' : 'purchasing.delivery.siteHint')}</p>
          {error('deliveryTarget', 'po-new-target-error')}
        </fieldset>
        <div className="space-y-1.5">
          <Label htmlFor="po-new-address">{t('deliveryAddress')}</Label>
          <Textarea
            id="po-new-address"
            rows={2}
            maxLength={PURCHASE_ORDER_ADDRESS_MAX}
            value={address}
            onChange={(event) => setTypedAddress(event.target.value)}
            aria-describedby="po-new-address-hint"
            data-testid="po-new-address"
          />
          <p id="po-new-address-hint" className="text-xs text-muted-foreground">
            {!address.trim() || previewError
              ? t('deliveryAddressHint')
              : translate(locale, addressChanged ? 'purchasing.delivery.changed' : effectiveTarget === 'project' ? 'purchasing.delivery.fromSite' : 'purchasing.delivery.fromDepot')}
          </p>
          {addressChanged && usualAddress ? (
            <Button type="button" variant="link" size="sm" className="h-auto min-h-11 px-0 sm:min-h-0" onClick={() => setTypedAddress(null)} data-testid="po-new-address-default">
              {translate(locale, 'purchasing.delivery.useDefault')}
            </Button>
          ) : null}
          {effectiveTarget === 'project' && delivery?.contact ? (
            <p className="text-xs text-muted-foreground" data-testid="po-new-contact">
              {translate(locale, 'purchasing.delivery.siteLead', { name: delivery.contact.name ?? '–', phone: delivery.contact.phone ?? '–' })}
            </p>
          ) : null}
          {error('deliveryAddress', 'po-new-address-error')}
        </div>
        {delivery ? <OrderWarnings address={address.trim() || usualAddress || null} contact={delivery.contact} toSite={effectiveTarget === 'project'} overOrders={[]} /> : null}
        {formError ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant={canFinalise ? 'outline' : 'default'} className="min-h-11 sm:min-h-9" disabled={saving !== null} data-testid="po-new-submit">
            {saving === 'draft' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('createDraft')}
          </Button>
          {canFinalise ? (
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={saving !== null} onClick={() => void save('finalise')} data-testid="po-new-finalise">
              {saving === 'finalise' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('actions.validateSend')}
            </Button>
          ) : null}
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
