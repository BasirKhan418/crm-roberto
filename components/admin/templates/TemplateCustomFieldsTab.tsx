'use client';

import { useRef, useState } from 'react';

import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';

import { CustomFieldDefinitionForm, type DefinitionFormSubmit } from '@/components/custom-fields/CustomFieldDefinitionForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { Locale } from '@/components/providers/locale-provider';
import type { CustomFieldDefinitionItem } from '@/hooks/useCustomFields';
import { CUSTOM_FIELD_ENTITIES, type CustomFieldEntity } from '@/lib/custom-fields/constants';
import { translate } from '@/lib/i18n/messages';
import type { EditorDraft } from '@/lib/templates/template-editor';

import { templateAdminMessages } from './template-admin-text';

type FieldDraft = EditorDraft['customFields'][number];

/**
 * M09/F5 "Custom fields" tab: the template's fields per record type, edited with the M02 CustomFieldDefinitionForm in
 * template mode (same Zod schema; nothing is sent to /api/custom-fields: the field goes into the template draft).
 */
export function TemplateCustomFieldsTab({
  fields,
  locale,
  errors,
  onChange,
}: {
  fields: FieldDraft[];
  locale: Locale;
  errors: Record<string, string>;
  onChange: (fields: FieldDraft[]) => void;
}) {
  const t = templateAdminMessages[locale].customFields;
  const entityLabel = (entity: string) => translate(locale, `customFields.ui.entities.${entity}`);
  const typeLabel = (type: string) => translate(locale, `customFields.ui.types.${type}`);
  const [entity, setEntity] = useState<CustomFieldEntity>('project');
  // undefined = closed, null = new field, number = index in `fields`
  const [editing, setEditing] = useState<number | null | undefined>(undefined);
  const [formNonce, setFormNonce] = useState(0);
  const openerRef = useRef<HTMLElement | null>(null);

  const rows = fields.map((field, index) => ({ field, index })).filter((row) => row.field.entity === entity);
  const errorsOf = (index: number) =>
    Object.entries(errors)
      .filter(([path]) => path === `customFields.${index}` || path.startsWith(`customFields.${index}.`))
      .map(([, message]) => message);

  function open(target: number | null, opener: HTMLElement) {
    openerRef.current = opener;
    setFormNonce((value) => value + 1);
    setEditing(target);
  }

  async function handleSubmit(submit: DefinitionFormSubmit): Promise<{ field?: string; message: string }[] | null> {
    // Template mode always submits the full definition (mode "create").
    const body = submit.body as FieldDraft;
    const clash = fields.some((field, index) => index !== editing && field.entity === body.entity && field.key === body.key);
    if (clash) return [{ field: 'key', message: t.duplicateKey }];
    onChange(editing === null || editing === undefined ? [...fields, body] : fields.map((field, index) => (index === editing ? body : field)));
    setEditing(undefined);
    return null;
  }

  const current = typeof editing === 'number' ? fields[editing] : null;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.description}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="w-full space-y-1.5 sm:max-w-xs">
          <Label htmlFor="tpl-cf-entity">{t.entity}</Label>
          <Select value={entity} onValueChange={(value) => setEntity(value as CustomFieldEntity)}>
            <SelectTrigger id="tpl-cf-entity" data-testid="tpl-cf-entity" className="min-h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUSTOM_FIELD_ENTITIES.map((item) => (
                <SelectItem key={item} value={item}>
                  {entityLabel(item)} ({fields.filter((field) => field.entity === item).length})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" className="min-h-11" data-testid="tpl-cf-add" onClick={(event) => open(null, event.currentTarget)}>
          <PlusIcon className="size-4" aria-hidden />
          {t.add}
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-6 text-center text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <ul className="space-y-2" data-testid="tpl-cf-list">
          {rows.map(({ field, index }) => {
            const label = field.label[locale] || field.label.en;
            const rowErrors = errorsOf(index);
            return (
              <li key={`${field.entity}.${field.key}.${index}`} className="space-y-1 rounded-lg border border-border/60 p-3" data-testid={`tpl-cf-${field.entity}-${field.key}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{label}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono">{field.key}</span> · {typeLabel(field.type)}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {field.required ? <Badge variant="outline">{translate(locale, 'customFields.ui.requiredLabel')}</Badge> : null}
                    <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={(event) => open(index, event.currentTarget)}>
                      <PencilIcon className="size-4" aria-hidden />
                      {t.edit}
                      <span className="sr-only">: {label}</span>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => onChange(fields.filter((_, position) => position !== index))}>
                      <Trash2Icon className="size-4" aria-hidden />
                      {t.remove}
                      <span className="sr-only">: {label}</span>
                    </Button>
                  </div>
                </div>
                {rowErrors.length > 0 ? <p className="text-xs text-destructive">{[...new Set(rowErrors)].join(' · ')}</p> : null}
              </li>
            );
          })}
        </ul>
      )}

      <Sheet open={editing !== undefined} onOpenChange={(next) => !next && setEditing(undefined)}>
        <SheetContent
          side="right"
          className="w-full gap-0 sm:max-w-2xl data-[side=right]:sm:max-w-2xl"
          data-testid="tpl-cf-sheet"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
        >
          <SheetHeader>
            <SheetTitle>{current ? t.formTitleEdit : t.formTitleNew}</SheetTitle>
            <SheetDescription>{t.formDescription}</SheetDescription>
          </SheetHeader>
          {editing !== undefined ? (
            <CustomFieldDefinitionForm
              key={formNonce}
              templateMode
              entity={(current?.entity as CustomFieldEntity | undefined) ?? entity}
              locale={locale}
              definition={current ? ({ ...current, _id: `template-${editing}` } as unknown as CustomFieldDefinitionItem) : null}
              onSubmit={handleSubmit}
              onCancel={() => setEditing(undefined)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

