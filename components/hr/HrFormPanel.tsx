'use client';

import { Fragment, useState, type FormEvent, type ReactNode } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { RecordPicker } from '@/components/contacts/RecordPicker';
import { hrText, type Locale } from '@/components/hr/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, type BusinessRequestResult } from '@/hooks/business-query';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { cn } from '@/lib/utils';

export type FormValue = string | boolean | string[];
export type FormValues = Record<string, FormValue>;
export type HrField = {
  name: string;
  label: string;
  type?: 'text' | 'date' | 'time' | 'number' | 'email' | 'tel' | 'textarea' | 'select' | 'checkbox' | 'multi' | 'project';
  /** `project`: the chosen project, already named on the screen. */
  current?: { _id: string; name: string } | null;
  options?: ReadonlyArray<{ value: string; label: string }>;
  required?: boolean;
  hint?: string;
  placeholder?: string;
  maxLength?: number;
  wide?: boolean;
  /** Shown only when this is true for the current values. */
  when?: (values: FormValues) => boolean;
  /** Title of the group that starts with this field. */
  group?: string;
};

export const selectClass = 'h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9';

/**
 * One form for every HR record: fields in, JSON body out. A side sheet on a computer, a drawer on a phone, with the
 * same checks as the rest of the application (server messages next to the field, unsaved changes asked before closing).
 */
export function HrFormPanel<T>({
  open,
  onOpenChange,
  title,
  description,
  fields,
  initial,
  derive,
  submit,
  onSaved,
  savedMessage,
  submitLabel,
  locale,
  testId,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  fields: HrField[];
  initial: FormValues;
  /** Other values that follow from a change (e.g. the details of a chosen account). */
  derive?: (name: string, value: FormValue, values: FormValues) => FormValues;
  /** `values`: the visible fields only. */
  submit: (values: FormValues) => Promise<BusinessRequestResult<T>>;
  onSaved: (data: T) => Promise<unknown> | void;
  savedMessage?: string;
  submitLabel?: string;
  locale: Locale;
  testId: string;
  children?: ReactNode;
}) {
  const t = hrText(locale);
  const [values, setValues] = useState<FormValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const snapshot = useDirtySnapshot(values, open ? testId : null);
  const guard = useUnsavedChangesGuard({ isDirty: open && snapshot.dirty, onSave: () => save() });
  const requestOpenChange = (next: boolean) => (next ? onOpenChange(true) : guard.requestLeave(() => onOpenChange(false)));
  const set = (name: string, value: FormValue) => setValues((current) => ({ ...current, [name]: value, ...derive?.(name, value, current) }));
  const visible = fields.filter((field) => !field.when || field.when(values));

  async function save(): Promise<boolean> {
    const missing = Object.fromEntries(visible.filter((field) => field.required && !String(values[field.name] ?? '').trim()).map((field) => [field.name, t(field.type === 'date' ? 'validation.dateRequired' : 'validation.required')]));
    if (Object.keys(missing).length > 0) {
      setErrors(missing);
      return false;
    }
    setSaving(true);
    const result = await submit(Object.fromEntries(visible.map((field) => [field.name, values[field.name] ?? ''])));
    setSaving(false);
    if (!result.ok) {
      setErrors(Object.fromEntries(Object.entries(apiFieldErrors(locale, result.errors)).map(([field, message]) => [field.split('.').pop() ?? field, message])));
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    toast.success(savedMessage ?? t('actions.saved'));
    await onSaved(result.data);
    guard.allowLeave();
    onOpenChange(false);
    return true;
  }

  const control = (field: HrField) => {
    const id = `${testId}-${field.name}`;
    const value = values[field.name];
    const shared = { id, 'data-testid': id, 'aria-invalid': Boolean(errors[field.name]), 'aria-describedby': errors[field.name] ? `${id}-error` : field.hint ? `${id}-hint` : undefined } as const;
    if (field.type === 'textarea') return <Textarea {...shared} rows={3} value={String(value ?? '')} maxLength={field.maxLength} placeholder={field.placeholder} onChange={(event) => set(field.name, event.target.value)} />;
    if (field.type === 'select') {
      return (
        <select {...shared} className={selectClass} value={String(value ?? '')} onChange={(event) => set(field.name, event.target.value)}>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
    }
    if (field.type === 'project') return <RecordPicker id={id} source="project" value={String(value ?? '')} onChange={(next) => set(field.name, next)} current={field.current} noneLabel={field.placeholder} invalid={Boolean(errors[field.name])} testId={id} />;
    if (field.type === 'multi') {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={field.label} data-testid={id}>
          {field.options?.map((option) => {
            const on = chosen.includes(option.value);
            return (
              <Button key={option.value} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on} className="min-h-11 min-w-11 sm:min-h-8" onClick={() => set(field.name, on ? chosen.filter((item) => item !== option.value) : [...chosen, option.value])}>
                {option.label}
              </Button>
            );
          })}
        </div>
      );
    }
    return <Input {...shared} type={field.type === 'number' ? 'text' : (field.type ?? 'text')} inputMode={field.type === 'number' ? 'decimal' : undefined} value={String(value ?? '')} maxLength={field.maxLength} placeholder={field.placeholder} autoComplete="off" onChange={(event) => set(field.name, event.target.value)} />;
  };

  return (
    <ResponsivePanel
      open={open}
      onOpenChange={requestOpenChange}
      title={title}
      description={description}
      testId={testId}
      footer={
        <>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => requestOpenChange(false)} data-testid={`${testId}-cancel`}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={`${testId}-fields`} className="min-h-11 sm:min-h-9" disabled={saving} data-testid={`${testId}-submit`}>
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {submitLabel ?? t('actions.save')}
          </Button>
        </>
      }
    >
      <form
        id={`${testId}-fields`}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-4 pt-2"
        noValidate
      >
        <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
          {visible.map((field) => {
            const id = `${testId}-${field.name}`;
            const wide = field.wide || field.type === 'textarea' || field.type === 'multi' || field.type === 'checkbox';
            return (
              <Fragment key={field.name}>
                {field.group ? <h3 className="border-b pt-3 pb-1 text-sm font-semibold sm:col-span-2">{field.group}</h3> : null}
                <div className={cn('min-w-0 space-y-1.5', wide && 'sm:col-span-2')}>
                  {field.type === 'checkbox' ? (
                    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
                      <Checkbox checked={values[field.name] === true} onCheckedChange={(next) => set(field.name, next === true)} data-testid={id} />
                      {field.label}
                    </label>
                  ) : (
                    <>
                      <Label htmlFor={field.type === 'multi' ? undefined : id}>
                        {field.label}
                        {field.required ? <span aria-hidden> *</span> : null}
                      </Label>
                      {control(field)}
                    </>
                  )}
                  {field.hint ? (
                    <p id={`${id}-hint`} className="text-xs text-muted-foreground">
                      {field.hint}
                    </p>
                  ) : null}
                  {errors[field.name] ? (
                    <p id={`${id}-error`} className="text-xs text-destructive" role="alert">
                      {errors[field.name]}
                    </p>
                  ) : null}
                </div>
              </Fragment>
            );
          })}
        </fieldset>
        {children}
      </form>
    </ResponsivePanel>
  );
}
