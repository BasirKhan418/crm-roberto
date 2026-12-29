'use client';

import { useState } from 'react';

import { Loader2Icon } from 'lucide-react';
import { Controller, useForm, useWatch, type FieldErrors, type Resolver } from 'react-hook-form';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { SupplierCombobox } from '@/components/materials/pickers';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { UnitInput } from '@/components/ui/unit-input';
import { useMaterials } from '@/hooks/useMaterials';
import { materialCategoryOptions } from '@/lib/materials/categories';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { MaterialItem } from '@/hooks/useMaterials';
import { translate } from '@/lib/i18n/messages';
import { MATERIAL_CATEGORY_MAX, MATERIAL_DESCRIPTION_MAX, MATERIAL_NAME_MAX, MATERIAL_SKU_MAX, MATERIAL_UNIT_MAX } from '@/lib/materials/constants';
import { materialFormDefaults, materialFormToBody, type MaterialFormValues } from '@/lib/materials/ui-material-form';
import { createMaterialSchema, updateMaterialSchema } from '@/validators/material.schema';

const FIELDS: ReadonlyArray<keyof MaterialFormValues> = ['name', 'sku', 'unit', 'category', 'description', 'defaultSupplierId', 'purchasePriceExclTax', 'vatRate', 'reorderLevel', 'packLabel', 'packContent', 'wastagePercent', 'location', 'isActive'];

/** API / schema path → form field (the pack is one object in the body, two inputs in the form). */
function formField(path: ReadonlyArray<PropertyKey>): keyof MaterialFormValues | null {
  const [first, second] = path.map(String);
  if (first === 'packaging') return second === 'contentQty' ? 'packContent' : 'packLabel';
  return FIELDS.includes(first as keyof MaterialFormValues) ? (first as keyof MaterialFormValues) : null;
}

/**
 * M06/F1: create / edit a material (Sheet on desktop, Drawer on phones). react-hook-form keeps the typed text; the
 * resolver maps it to the API body and validates it with the SAME schema as POST / PATCH /api/materials. The purchase
 * price field exists only for users who may see material costs (M06-D5); stock is never edited here (ledger only).
 */
export function MaterialFormPanel({
  open,
  onOpenChange,
  material,
  initialName,
  canViewCost,
  canPickSupplier,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = create. */
  material: MaterialItem | null;
  /** Create only: prefilled name (inline create from a material search). */
  initialName?: string;
  canViewCost: boolean;
  /** suppliers:view: the default supplier can be picked. */
  canPickSupplier: boolean;
  onSaved: (material: MaterialItem) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const mode = material ? 'edit' : 'create';
  const schema = material ? updateMaterialSchema : createMaterialSchema;
  const [formError, setFormError] = useState<string | null>(null);
  const { materials: knownMaterials } = useMaterials({ limit: 100 }, open);
  const categoryOptions = materialCategoryOptions(locale === 'fr' ? 'fr' : 'en', knownMaterials.map((item) => item.category));
  const [supplier, setSupplier] = useState<{ id: string; label: string } | null>(material?.supplier ? { id: material.supplier._id, label: material.supplier.name } : null);

  const resolver: Resolver<MaterialFormValues> = async (values) => {
    const parsed = schema.safeParse(materialFormToBody(values, { canViewCost, mode }));
    if (parsed.success) return { values, errors: {} };
    const errors: FieldErrors<MaterialFormValues> = {};
    for (const issue of parsed.error.issues) {
      const field = formField(issue.path);
      if (field && !errors[field]) errors[field] = { type: 'validate', message: issue.message };
    }
    return { values: {}, errors };
  };

  const form = useForm<MaterialFormValues>({
    resolver,
    defaultValues: { ...materialFormDefaults(material, locale), ...(material ? {} : { name: initialName ?? '' }) },
  });
  const { register, handleSubmit, control, setError, setValue, formState } = form;
  const p = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.stock.${key}`, vars);
  const [packLabel, reorderUnit, unitValue] = useWatch({ control, name: ['packLabel', 'reorderUnit', 'unit'] });
  const errorText = (field: keyof MaterialFormValues) => {
    const message = formState.errors[field]?.message;
    return message ? apiMessageText(locale, String(message)) : null;
  };
  const fieldError = (field: keyof MaterialFormValues) => {
    const text = errorText(field);
    return text ? (
      <p id={`material-${field}-error`} className="text-xs text-red-700 dark:text-red-300">
        {text}
      </p>
    ) : null;
  };
  const describedBy = (field: keyof MaterialFormValues) => (formState.errors[field] ? `material-${field}-error` : undefined);

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    const body = materialFormToBody(values, { canViewCost, mode });
    const result = material
      ? await sendBusinessRequest<{ item: MaterialItem }>(`/api/materials/${material._id}`, 'PATCH', body)
      : await sendBusinessRequest<{ item: MaterialItem }>('/api/materials', 'POST', body);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      let mapped = false;
      for (const [path, message] of Object.entries(fields)) {
        const field = formField(path.split('.'));
        if (field) {
          setError(field, { type: 'server', message });
          mapped = true;
        }
      }
      if (result.status === 409 && result.message.includes('skuInUse')) {
        setError('sku', { type: 'server', message: apiMessageText(locale, result.message) });
        mapped = true;
      }
      if (!mapped) setFormError(apiMessageText(locale, result.message));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(material ? t('saved') : t('created', { name: result.data.item.name }));
    onSaved(result.data.item);
    onOpenChange(false);
  });

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={material ? t('editTitle') : t('createTitle')} description={t('formDescription')} testId="material-form">
      <form className="space-y-3" onSubmit={submit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="material-name">{t('fieldName')}</Label>
          <Input id="material-name" maxLength={MATERIAL_NAME_MAX} aria-invalid={Boolean(formState.errors.name)} aria-describedby={describedBy('name')} {...register('name')} data-testid="material-name" />
          {fieldError('name')}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="material-sku">{t('fieldSku')}</Label>
            <Input id="material-sku" maxLength={MATERIAL_SKU_MAX} aria-invalid={Boolean(formState.errors.sku)} aria-describedby={describedBy('sku')} {...register('sku')} data-testid="material-sku" />
            {fieldError('sku')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="material-unit">{t('fieldUnit')}</Label>
            <UnitInput
              id="material-unit"
              locale={locale}
              maxLength={MATERIAL_UNIT_MAX}
              placeholder={t('unitPlaceholder')}
              invalid={Boolean(formState.errors.unit)}
              describedBy={describedBy('unit')}
              value={unitValue ?? ''}
              onChange={(unit) => setValue('unit', unit, { shouldDirty: true, shouldValidate: formState.isSubmitted })}
              testId="material-unit"
            />
            {fieldError('unit')}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="material-category">{t('fieldCategory')}</Label>
          <Input
            id="material-category"
            list="material-category-options"
            autoComplete="off"
            maxLength={MATERIAL_CATEGORY_MAX}
            aria-invalid={Boolean(formState.errors.category)}
            aria-describedby={describedBy('category')}
            {...register('category')}
            data-testid="material-category"
          />
          {/* Test report v3 I6: the categories already used, then common ones (the field stays free text). */}
          <datalist id="material-category-options">
            {categoryOptions.map((category) => (
              <option key={category} value={category} />
            ))}
          </datalist>
          {fieldError('category')}
        </div>
        {canPickSupplier ? (
          <div className="space-y-1.5">
            <Label htmlFor="material-supplier">{t('fieldSupplier')}</Label>
            <Controller
              control={control}
              name="defaultSupplierId"
              render={({ field }) => (
                <SupplierCombobox
                  inputId="material-supplier"
                  selected={supplier}
                  onSelect={(picked) => {
                    setSupplier(picked ? { id: picked.id, label: picked.label } : null);
                    field.onChange(picked?.id ?? '');
                  }}
                  testId="material-supplier"
                />
              )}
            />
            {fieldError('defaultSupplierId')}
          </div>
        ) : (
          <dl className="text-sm">
            <div className="space-y-1">
              <dt className="font-medium">{t('fieldSupplier')}</dt>
              <dd className="text-muted-foreground">{material?.supplier?.name ?? t('noSupplier')}</dd>
            </div>
          </dl>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {canViewCost ? (
            <div className="space-y-1.5">
              <Label htmlFor="material-price">{t('fieldPurchasePrice')}</Label>
              <Input
                id="material-price"
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={Boolean(formState.errors.purchasePriceExclTax)}
                aria-describedby={describedBy('purchasePriceExclTax')}
                {...register('purchasePriceExclTax')}
                data-testid="material-price"
              />
              {fieldError('purchasePriceExclTax')}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="material-vat">{t('fieldVatRate')}</Label>
            <Input id="material-vat" inputMode="decimal" autoComplete="off" placeholder="17" aria-invalid={Boolean(formState.errors.vatRate)} aria-describedby={describedBy('vatRate')} {...register('vatRate')} />
            {fieldError('vatRate')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="material-reorder">{t('fieldReorderLevel')}</Label>
            <Input
              id="material-reorder"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={Boolean(formState.errors.reorderLevel)}
              aria-describedby={describedBy('reorderLevel')}
              {...register('reorderLevel')}
              data-testid="material-reorder"
            />
            {fieldError('reorderLevel')}
          </div>
        </div>
        {/* Client spec 21 Dec 2026 §5.2: pack, wastage, depot location; the minimum in units or in packs. */}
        <fieldset className="space-y-3 rounded-lg border p-3" data-testid="material-pack-fields">
          <legend className="px-1 text-sm font-medium">{p('packTitle')}</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="material-pack-label">{p('packLabel')}</Label>
              <Input id="material-pack-label" maxLength={40} placeholder={p('packLabelPlaceholder')} aria-invalid={Boolean(formState.errors.packLabel)} aria-describedby={describedBy('packLabel')} {...register('packLabel')} data-testid="material-pack-label" />
              {fieldError('packLabel')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="material-pack-content">{p('packContent', { unit: unitValue || t('fieldUnit') })}</Label>
              <Input id="material-pack-content" inputMode="decimal" autoComplete="off" placeholder="24" aria-invalid={Boolean(formState.errors.packContent)} aria-describedby={describedBy('packContent')} {...register('packContent')} data-testid="material-pack-content" />
              {fieldError('packContent')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="material-wastage">{p('wastage')}</Label>
              <Input id="material-wastage" inputMode="decimal" autoComplete="off" placeholder="10" aria-invalid={Boolean(formState.errors.wastagePercent)} aria-describedby={describedBy('wastagePercent')} {...register('wastagePercent')} data-testid="material-wastage" />
              {fieldError('wastagePercent')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="material-location">{p('location')}</Label>
              <Input id="material-location" maxLength={120} placeholder={p('locationPlaceholder')} aria-invalid={Boolean(formState.errors.location)} aria-describedby={describedBy('location')} {...register('location')} data-testid="material-location" />
              {fieldError('location')}
            </div>
          </div>
          {packLabel.trim() ? (
            <div className="space-y-1.5">
              <span className="text-xs text-muted-foreground">{p('minimumIn')}</span>
              <div className="flex gap-2" role="radiogroup" aria-label={p('minimumIn')}>
                {(['base', 'pack'] as const).map((value) => (
                  <label key={value} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${reorderUnit === value ? 'border-primary bg-primary/5 font-medium' : ''}`}>
                    <input type="radio" value={value} {...register('reorderUnit')} data-testid={`material-reorder-unit-${value}`} />
                    {value === 'pack' ? packLabel.trim() : unitValue || t('fieldUnit')}
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </fieldset>
        <div className="space-y-1.5">
          <Label htmlFor="material-description">{t('fieldDescription')}</Label>
          <Textarea id="material-description" rows={3} maxLength={MATERIAL_DESCRIPTION_MAX} aria-invalid={Boolean(formState.errors.description)} aria-describedby={describedBy('description')} {...register('description')} />
          {fieldError('description')}
        </div>
        {material ? (
          <Controller
            control={control}
            name="isActive"
            render={({ field }) => (
              <div className="flex min-h-11 items-center gap-3">
                <Switch id="material-active" checked={field.value} onCheckedChange={field.onChange} />
                <Label htmlFor="material-active" className="font-normal">
                  {t('fieldActive')}
                </Label>
              </div>
            )}
          />
        ) : null}
        {!material ? <p className="text-xs text-muted-foreground">{t('stockStartsAtZero')}</p> : null}
        {formError ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={formState.isSubmitting} data-testid="material-submit">
            {formState.isSubmitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {material ? t('save') : t('create')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
