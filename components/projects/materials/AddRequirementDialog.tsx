'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { MaterialFormPanel } from '@/components/materials/MaterialFormPanel';
import { MaterialCombobox, type PickedMaterial } from '@/components/materials/pickers';
import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { translate } from '@/lib/i18n/messages';
import { MATERIAL_REQUIREMENT_NOTES_MAX } from '@/lib/materials/constants';
import { parseQuantityText } from '@/lib/materials/ui-format';
import { createRequirementSchema } from '@/validators/material.schema';

/**
 * M06/F1: add a material requirement to the project (POST /api/projects/[id]/material-requirements, materials:create):
 * material combobox with search (+ inline "Create material" when allowed), required quantity ("12,5" or "12.5"),
 * needed-by day, notes. Validated with the API's createRequirementSchema.
 */
export function AddRequirementDialog({
  projectId,
  canCreateMaterial,
  canViewCost,
  canPickSupplier,
  onOpenChange,
  onDone,
}: {
  projectId: string;
  canCreateMaterial: boolean;
  canViewCost: boolean;
  canPickSupplier: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const [material, setMaterial] = useState<PickedMaterial | null>(null);
  const [quantityText, setQuantityText] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const parsed = parseQuantityText(quantityText);
    const body = { materialId: material?._id ?? '', requiredQty: typeof parsed === 'number' ? parsed : quantityText, neededBy, notes };
    const check = createRequirementSchema.safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (!next[field]) next[field] = apiMessageText(locale, field === 'materialId' ? 'materials.ui.materialRequired' : issue.message);
      }
      setErrors(next);
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/material-requirements`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('requirementAdded', { name: material?.name ?? '' }));
    onDone();
    onOpenChange(false);
  }

  const error = (field: string) =>
    errors[field] ? (
      <p id={`req-add-${field}-error`} className="text-xs text-red-700 dark:text-red-300">
        {errors[field]}
      </p>
    ) : null;

  return (
    <>
      <StateDialog open onOpenChange={onOpenChange} title={t('addRequirementTitle')} description={t('addRequirementDescription')} testId="req-add-dialog" className="sm:max-w-lg">
        <form className="space-y-3" onSubmit={submit} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="req-add-material">{t('fieldMaterial')}</Label>
            <MaterialCombobox
              inputId="req-add-material"
              selected={material}
              onSelect={setMaterial}
              onCreate={canCreateMaterial ? (name) => setCreating(name) : undefined}
              invalid={Boolean(errors.materialId)}
              describedBy={errors.materialId ? 'req-add-materialId-error' : undefined}
              testId="req-add-material"
            />
            {error('materialId')}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="req-add-quantity">{material ? t('quantityIn', { unit: material.unit }) : t('fieldRequiredQty')}</Label>
              <Input
                id="req-add-quantity"
                inputMode="decimal"
                autoComplete="off"
                value={quantityText}
                onChange={(event) => setQuantityText(event.target.value)}
                aria-invalid={Boolean(errors.requiredQty)}
                aria-describedby={errors.requiredQty ? 'req-add-requiredQty-error' : undefined}
                data-testid="req-add-quantity"
              />
              {error('requiredQty')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="req-add-needed-by">{t('fieldNeededBy')}</Label>
              <Input
                id="req-add-needed-by"
                type="date"
                value={neededBy}
                onChange={(event) => setNeededBy(event.target.value)}
                aria-invalid={Boolean(errors.neededBy)}
                aria-describedby={errors.neededBy ? 'req-add-neededBy-error' : undefined}
                data-testid="req-add-needed-by"
              />
              {error('neededBy')}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="req-add-notes">{t('fieldNotes')}</Label>
            <Textarea id="req-add-notes" rows={2} maxLength={MATERIAL_REQUIREMENT_NOTES_MAX} value={notes} onChange={(event) => setNotes(event.target.value)} aria-describedby={errors.notes ? 'req-add-notes-error' : undefined} />
            {error('notes')}
          </div>
          {formError ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="req-add-submit">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('addRequirement')}
            </Button>
          </DialogFooter>
        </form>
      </StateDialog>
      {creating !== null ? (
        <MaterialFormPanel
          open
          onOpenChange={(open) => {
            if (!open) setCreating(null);
          }}
          material={null}
          initialName={creating}
          canViewCost={canViewCost}
          canPickSupplier={canPickSupplier}
          onSaved={(created) => setMaterial({ _id: created._id, name: created.name, unit: created.unit, sku: created.sku, available: created.available })}
        />
      ) : null}
    </>
  );
}
