'use client';

import { useMemo, useState } from 'react';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArchiveIcon, ArchiveRestoreIcon, ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';

import { CustomFieldInput } from '@/components/custom-fields/CustomFieldInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { CustomFieldDefinitionItem } from '@/hooks/useCustomFields';
import {
  CUSTOM_FIELD_PDF_ENTITIES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldDefinitionLike,
  type CustomFieldEntity,
  type CustomFieldValue,
} from '@/lib/custom-fields/constants';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { createCustomFieldSchema } from '@/validators/custom-field.schema';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

type Locale = 'en' | 'fr';
type FormInput = z.input<typeof createCustomFieldSchema>;
type FormOutput = z.output<typeof createCustomFieldSchema>;

const FLAG_FIELDS = ['required', 'showInForm', 'showInList', 'filterable', 'showOnPdf', 'includeInExport'] as const;

/** "Surface habitable" → "surface_habitable" (key pattern ^[a-z][a-z0-9_]{1,39}$). */
export function slugifyKey(label: string): string {
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40);
  return slug.length >= 2 ? slug : '';
}

export type DefinitionFormSubmit =
  | { mode: 'create'; body: FormOutput }
  | { mode: 'edit'; body: Partial<FormOutput> };

export type DefinitionFormProps = {
  entity: CustomFieldEntity;
  locale: Locale;
  definition?: CustomFieldDefinitionItem | null;
  /** Resolves to null on success, or the server error (field path + i18n message) to show. */
  onSubmit: (submit: DefinitionFormSubmit) => Promise<{ field?: string; message: string }[] | null>;
  onCancel: () => void;
  /**
   * M09/F5 "template mode" (Super Admin template builder): no stored records depend on the definition yet, so an
   * existing definition is edited like a new one (key, type and options stay editable) and the submit is always
   * `{ mode: 'create', body }` with the full definition. Default false: unchanged M02 behaviour for companies.
   */
  templateMode?: boolean;
};

function defaultsFrom(entity: CustomFieldEntity, definition?: CustomFieldDefinitionItem | null): FormInput {
  return {
    entity,
    key: definition?.key ?? '',
    label: { en: definition?.label.en ?? '', fr: definition?.label.fr ?? '' },
    type: definition?.type ?? 'text',
    options: (definition?.options ?? []).map((option) => ({
      value: option.value,
      label: { en: option.label?.en ?? '', fr: option.label?.fr ?? '' },
      archived: Boolean(option.archived),
    })),
    multiple: definition?.multiple ?? false,
    unit: definition?.unit ?? null,
    allowedUnits: definition?.allowedUnits ?? [],
    decimals: definition?.decimals ?? 2,
    helpText: { en: definition?.helpText?.en ?? '', fr: definition?.helpText?.fr ?? '' },
    required: definition?.required ?? false,
    showInForm: definition?.showInForm ?? true,
    showInList: definition?.showInList ?? false,
    filterable: definition?.filterable ?? false,
    showOnPdf: definition?.showOnPdf ?? false,
    includeInExport: definition?.includeInExport ?? true,
  };
}

export function CustomFieldDefinitionForm({ entity, locale, definition, onSubmit, onCancel, templateMode = false }: DefinitionFormProps) {
  const isEdit = Boolean(definition) && !templateMode;
  const t = (key: string, replacements?: Record<string, string>) => translate(locale, `customFields.ui.${key}`, replacements);
  const tr = (message?: string) => (message ? resolveTranslatedText(locale, message.startsWith('__i18n__:') ? message : `__i18n__:${message}`, message) : null);

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(createCustomFieldSchema),
    defaultValues: defaultsFrom(entity, definition),
    mode: 'onSubmit',
  });
  const { control, register, handleSubmit, setValue, setError, formState } = form;
  const options = useFieldArray({ control, name: 'options' });
  const [keyTouched, setKeyTouched] = useState(isEdit);
  const [unitsText, setUnitsText] = useState((definition?.allowedUnits ?? []).join(', '));
  const [previewValue, setPreviewValue] = useState<CustomFieldValue>(null);
  const originalOptionValues = useMemo(() => new Set(templateMode ? [] : (definition?.options ?? []).map((option) => option.value)), [definition, templateMode]);

  const watched = useWatch({ control }) as FormInput;
  const type = watched.type ?? 'text';
  const pdfAllowed = (CUSTOM_FIELD_PDF_ENTITIES as readonly string[]).includes(entity);

  const previewDefinition: CustomFieldDefinitionLike = {
    entity,
    key: watched.key || 'preview',
    label: { en: watched.label?.en || t('preview'), fr: watched.label?.fr || t('preview') },
    type,
    options: (watched.options ?? []).filter((option) => option?.value).map((option) => ({ value: option.value, label: option.label, archived: option.archived })),
    multiple: watched.multiple,
    unit: watched.unit ?? null,
    allowedUnits: watched.allowedUnits ?? [],
    decimals: watched.decimals,
    required: watched.required,
    helpText: { en: watched.helpText?.en ?? null, fr: watched.helpText?.fr ?? null },
  };

  const errorOf = (path: string): string | null => {
    const parts = path.split('.');
    let node: unknown = formState.errors;
    for (const part of parts) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined;
    const message = localizeServerMessage(node && typeof node === 'object' ? (node as { message?: string }).message : undefined);
    return tr(message);
  };

  const submit = handleSubmit(async (values) => {
    const body: FormOutput = {
      ...values,
      helpText: { en: values.helpText?.en ?? null, fr: values.helpText?.fr ?? null },
    };
    const payload: DefinitionFormSubmit = isEdit
      ? {
          mode: 'edit',
          body: {
            label: body.label,
            ...(body.type === 'list' ? { options: body.options } : {}),
            ...(body.type === 'amount_unit' ? { unit: body.unit, allowedUnits: body.allowedUnits } : {}),
            ...(body.type === 'number' || body.type === 'amount_unit' ? { decimals: body.decimals } : {}),
            helpText: body.helpText,
            required: body.required,
            showInForm: body.showInForm,
            showInList: body.showInList,
            filterable: body.filterable,
            showOnPdf: pdfAllowed ? body.showOnPdf : false,
            includeInExport: body.includeInExport,
          },
        }
      : { mode: 'create', body: { ...body, showOnPdf: pdfAllowed ? body.showOnPdf : false } };
    const issues = await onSubmit(payload);
    for (const issue of issues ?? []) {
      if (issue.field) setError(issue.field as keyof FormInput, { message: issue.message });
    }
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pt-1 pb-5 sm:px-6">
        <section className="space-y-4" aria-labelledby="cf-form-section-details">
          <h3 id="cf-form-section-details" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('sectionDetails')}
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cf-form-label-en">{t('labelEn')}</Label>
              <Input
                id="cf-form-label-en"
                data-testid="cf-form-label-en"
                aria-invalid={errorOf('label.en') ? true : undefined}
                {...register('label.en', {
                  onChange: (event) => {
                    if (!keyTouched) setValue('key', slugifyKey(event.target.value));
                  },
                })}
              />
              {errorOf('label.en') ? <p className="text-xs text-destructive">{errorOf('label.en')}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cf-form-label-fr">{t('labelFr')}</Label>
              <Input id="cf-form-label-fr" data-testid="cf-form-label-fr" aria-invalid={errorOf('label.fr') ? true : undefined} {...register('label.fr')} />
              {errorOf('label.fr') ? <p className="text-xs text-destructive">{errorOf('label.fr')}</p> : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cf-form-key">{t('key')}</Label>
              <Input
                id="cf-form-key"
                data-testid="cf-form-key"
                readOnly={isEdit}
                aria-readonly={isEdit || undefined}
                aria-describedby="cf-form-key-help"
                aria-invalid={errorOf('key') ? true : undefined}
                className="font-mono"
                {...register('key', { onChange: () => setKeyTouched(true) })}
              />
              <p id="cf-form-key-help" className="text-xs text-foreground/75">
                {t('keyHelp')}
              </p>
              {errorOf('key') ? <p className="text-xs text-destructive">{errorOf('key')}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cf-form-type">{t('type')}</Label>
              <Controller
                control={control}
                name="type"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange} disabled={isEdit}>
                    <SelectTrigger id="cf-form-type" data-testid="cf-form-type" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CUSTOM_FIELD_TYPES.map((item) => (
                        <SelectItem key={item} value={item} data-testid={`cf-form-type-${item}`}>
                          {t(`types.${item}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          {type === 'list' ? (
            <fieldset className="space-y-3 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-sm font-medium">{t('options')}</legend>
              {options.fields.map((option, index) => {
                const isOriginal = originalOptionValues.has(option.value);
                const archived = watched.options?.[index]?.archived;
                return (
                  <div key={option.id} className="grid gap-2 rounded-md bg-muted/30 p-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                    <Input
                      aria-label={`${t('optionValue')} ${index + 1}`}
                      placeholder={t('optionValue')}
                      readOnly={isOriginal}
                      data-testid={`cf-option-value-${index}`}
                      {...register(`options.${index}.value`)}
                    />
                    <Input aria-label={`${t('optionLabelEn')} ${index + 1}`} placeholder={t('optionLabelEn')} data-testid={`cf-option-en-${index}`} {...register(`options.${index}.label.en`)} />
                    <Input aria-label={`${t('optionLabelFr')} ${index + 1}`} placeholder={t('optionLabelFr')} data-testid={`cf-option-fr-${index}`} {...register(`options.${index}.label.fr`)} />
                    <div className="flex items-center gap-1">
                      <Button type="button" size="icon" variant="ghost" aria-label={t('moveUp')} disabled={index === 0} onClick={() => options.move(index, index - 1)}>
                        <ArrowUpIcon className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={t('moveDown')}
                        disabled={index === options.fields.length - 1}
                        onClick={() => options.move(index, index + 1)}
                      >
                        <ArrowDownIcon className="size-4" />
                      </Button>
                      {isOriginal ? (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={archived ? t('restoreOption') : t('archiveOption')}
                          aria-pressed={Boolean(archived)}
                          onClick={() => setValue(`options.${index}.archived`, !archived)}
                        >
                          {archived ? <ArchiveRestoreIcon className="size-4" /> : <ArchiveIcon className="size-4" />}
                        </Button>
                      ) : (
                        <Button type="button" size="icon" variant="ghost" aria-label={t('removeOption')} onClick={() => options.remove(index)}>
                          <Trash2Icon className="size-4" />
                        </Button>
                      )}
                    </div>
                    {archived ? <p className="text-xs text-muted-foreground sm:col-span-4">{t('archived')}</p> : null}
                  </div>
                );
              })}
              {errorOf('options') ? <p className="text-xs text-destructive">{errorOf('options')}</p> : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="cf-option-add"
                onClick={() => options.append({ value: '', label: { en: '', fr: '' }, archived: false })}
              >
                <PlusIcon className="size-4" /> {t('addOption')}
              </Button>
              <div className="flex items-center gap-2">
                <Controller
                  control={control}
                  name="multiple"
                  render={({ field }) => <Switch id="cf-form-multiple" checked={Boolean(field.value)} onCheckedChange={field.onChange} disabled={isEdit} />}
                />
                <Label htmlFor="cf-form-multiple" className="font-normal">
                  {t('multiple')}
                </Label>
              </div>
            </fieldset>
          ) : null}

          {type === 'amount_unit' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cf-form-unit">{t('unit')}</Label>
                <Input id="cf-form-unit" data-testid="cf-form-unit" maxLength={16} {...register('unit')} />
                {errorOf('unit') ? <p className="text-xs text-destructive">{errorOf('unit')}</p> : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cf-form-units">{t('allowedUnits')}</Label>
                <Input
                  id="cf-form-units"
                  value={unitsText}
                  aria-describedby="cf-form-units-help"
                  onChange={(event) => {
                    setUnitsText(event.target.value);
                    setValue(
                      'allowedUnits',
                      event.target.value
                        .split(',')
                        .map((unit) => unit.trim())
                        .filter(Boolean)
                    );
                  }}
                />
                <p id="cf-form-units-help" className="text-xs text-muted-foreground">
                  {t('allowedUnitsHelp')}
                </p>
                {errorOf('allowedUnits') ? <p className="text-xs text-destructive">{errorOf('allowedUnits')}</p> : null}
              </div>
            </div>
          ) : null}

          {type === 'number' || type === 'amount_unit' ? (
            <div className="max-w-[10rem] space-y-1.5">
              <Label htmlFor="cf-form-decimals">{t('decimals')}</Label>
              <Input id="cf-form-decimals" type="number" min={0} max={3} step={1} {...register('decimals', { valueAsNumber: true })} />
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cf-form-help-en">{t('helpTextEn')}</Label>
              <Input id="cf-form-help-en" maxLength={200} {...register('helpText.en')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cf-form-help-fr">{t('helpTextFr')}</Label>
              <Input id="cf-form-help-fr" maxLength={200} {...register('helpText.fr')} />
            </div>
          </div>
        </section>

        <fieldset className="space-y-3 border-t border-border/60 pt-5">
          <legend className="float-left mb-3 w-full text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('settings')}</legend>
          <div className="clear-both grid gap-2 sm:grid-cols-2">
            {FLAG_FIELDS.filter((flag) => flag !== 'showOnPdf' || pdfAllowed).map((flag) => (
              <div key={flag} className="flex min-h-11 items-center gap-2 rounded-md border border-border/50 px-3">
                <Controller
                  control={control}
                  name={flag}
                  render={({ field }) => (
                    <Switch id={`cf-form-${flag}`} data-testid={`cf-form-${flag}`} checked={Boolean(field.value)} onCheckedChange={field.onChange} />
                  )}
                />
                <Label htmlFor={`cf-form-${flag}`} className="font-normal">
                  {t(`${flag}Label`)}
                </Label>
              </div>
            ))}
          </div>
          {errorOf('required') ? <p className="text-xs text-destructive">{errorOf('required')}</p> : null}
          {errorOf('showOnPdf') ? <p className="text-xs text-destructive">{errorOf('showOnPdf')}</p> : null}
        </fieldset>

        <section className="space-y-3 border-t border-border/60 pt-5" aria-label={t('preview')}>
          <div className="space-y-0.5">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('preview')}</p>
            <p className="text-xs text-muted-foreground">{t('previewHint')}</p>
          </div>
          <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-4 sm:max-w-md">
            <CustomFieldInput definition={previewDefinition} value={previewValue} onChange={setPreviewValue} locale={locale} idPrefix="cf-preview" />
          </div>
        </section>
      </div>

      <div className="flex justify-end gap-2 border-t border-border/60 px-4 py-3 sm:px-6">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" data-testid="cf-form-submit" disabled={formState.isSubmitting}>
          {formState.isSubmitting ? t('saving') : t('save')}
        </Button>
      </div>
    </form>
  );
}
