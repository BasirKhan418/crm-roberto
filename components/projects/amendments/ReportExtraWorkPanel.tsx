'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useFieldArray, useForm, type Resolver } from 'react-hook-form';

import { ImageIcon, Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { MediaUploader } from '@/components/projects/media/MediaUploader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { reportAmendment } from '@/hooks/useProjectAmendments';
import { newLineKey, suggestedLineBodies, type SuggestedLineText } from '@/lib/construction/ui-amendments';
import { translate } from '@/lib/i18n/messages';
import { reportAmendmentSchema } from '@/validators/amendment.schema';

/** The API schema's title + description (react-hook-form validates with the SAME rules as POST …/amendments/report). */
const formSchema = reportAmendmentSchema.pick({ title: true, description: true });
type FormValues = { title: string; description: string | null; lines: SuggestedLineText[] };

/**
 * M07/F2 (agent A): "Report extra work" (from /field and from the project's Progress / Amendments tabs): title,
 * description, photos (the M06 uploader; the created media ids are attached), optional suggested lines
 * (description / unit / quantity, NO prices). POST /api/projects/[id]/amendments/report → status "reported" and the
 * managers are notified. Usable by technicians: nothing here shows or sends money.
 */
export function ReportExtraWorkPanel({ open, onOpenChange, projectId, projectLabel, onReported }: { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; projectLabel?: string | null; onReported?: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `amendments.ui.${key}`, vars);
  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={t('reportTitle')} description={projectLabel ? `${projectLabel} · ${t('reportDescription')}` : t('reportDescription')} testId="amendment-report-panel">
      {open ? (
        <ReportForm
          projectId={projectId}
          onDone={() => {
            onReported?.();
            onOpenChange(false);
          }}
        />
      ) : null}
    </ResponsivePanel>
  );
}

function ReportForm({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `amendments.ui.${key}`, vars);
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [showUploader, setShowUploader] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema) as unknown as Resolver<FormValues>,
    defaultValues: { title: '', description: '', lines: [] },
  });
  const { register, handleSubmit, formState, control, setError, getValues } = form;
  const lines = useFieldArray({ control, name: 'lines', keyName: 'fieldKey' });
  const errorOf = (name: 'title' | 'description') => {
    const message = formState.errors[name]?.message;
    return message ? apiMessageText(locale, String(message)) : null;
  };

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    const suggested = suggestedLineBodies(getValues('lines'));
    if (!suggested.ok) {
      setFormError(translate(locale, 'amendments.validation.invalidQuantity'));
      return;
    }
    const body = { title: values.title, description: values.description || null, mediaIds, ...(suggested.lines.length > 0 ? { suggestedLines: suggested.lines } : {}) };
    const parsed = reportAmendmentSchema.safeParse(body);
    if (!parsed.success) {
      setFormError(apiMessageText(locale, parsed.error.issues[0]?.message));
      return;
    }
    const result = await reportAmendment(projectId, body);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      if (fields.title) setError('title', { message: fields.title });
      setFormError(Object.values(fields)[0] ?? apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('reported'));
    onDone();
  });

  return (
    <div className="space-y-4 pt-2">
      <form id="amendment-report-form" onSubmit={(event) => void submit(event)} className="space-y-4" noValidate data-testid="amendment-report-form">
        <div className="space-y-1.5">
          <Label htmlFor="amendment-report-title">{t('title')}</Label>
          <Input id="amendment-report-title" className="min-h-11" maxLength={200} aria-invalid={Boolean(errorOf('title'))} aria-describedby={errorOf('title') ? 'amendment-report-title-error' : undefined} {...register('title')} data-testid="amendment-report-title" />
          {errorOf('title') ? (
            <p id="amendment-report-title-error" className="text-xs text-destructive" role="alert">
              {errorOf('title')}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="amendment-report-description">{t('description')}</Label>
          <Textarea id="amendment-report-description" rows={4} maxLength={5000} {...register('description')} data-testid="amendment-report-description" />
          {errorOf('description') ? (
            <p className="text-xs text-destructive" role="alert">
              {errorOf('description')}
            </p>
          ) : null}
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('suggestedLines')}</legend>
          {lines.fields.map((field, index) => (
            <div key={field.fieldKey} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_6rem_6rem_auto]" data-testid={`amendment-report-line-${index}`}>
              <div className="col-span-2 space-y-1 sm:col-span-1">
                <Label htmlFor={`amendment-report-line-${index}-description`}>{t('lineDescription')}</Label>
                <Input id={`amendment-report-line-${index}-description`} className="min-h-11" maxLength={4000} {...register(`lines.${index}.description` as const)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`amendment-report-line-${index}-unit`}>{t('lineUnit')}</Label>
                <Input id={`amendment-report-line-${index}-unit`} className="min-h-11" maxLength={20} {...register(`lines.${index}.unit` as const)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`amendment-report-line-${index}-quantity`}>{t('lineQuantity')}</Label>
                <Input id={`amendment-report-line-${index}-quantity`} className="min-h-11" inputMode="decimal" autoComplete="off" {...register(`lines.${index}.quantityText` as const)} />
              </div>
              <div className="col-span-2 flex items-end justify-end sm:col-span-1">
                <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => lines.remove(index)} aria-label={t('removeSuggestedLine', { index: index + 1 })}>
                  <Trash2Icon className="size-4" aria-hidden />
                  <span className="sr-only sm:not-sr-only">{t('removeSuggestedLine', { index: index + 1 })}</span>
                </Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => lines.append({ key: newLineKey(), description: '', unit: '', quantityText: '' })} data-testid="amendment-report-add-line">
            <PlusIcon className="size-4" aria-hidden />
            {t('addSuggestedLine')}
          </Button>
        </fieldset>
      </form>

      <section className="space-y-2" aria-label={t('photos')}>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setShowUploader((value) => !value)} aria-expanded={showUploader} data-testid="amendment-report-photos-toggle">
            <ImageIcon className="size-4" aria-hidden />
            {showUploader ? t('hidePhotos') : t('addPhotos')}
          </Button>
          {mediaIds.length > 0 ? (
            <span className="text-sm text-muted-foreground" data-testid="amendment-report-photo-count">
              {t('photosAttached', { count: mediaIds.length })}
            </span>
          ) : null}
        </div>
        {showUploader ? (
          <MediaUploader
            projectId={projectId}
            onUploaded={(ids) => setMediaIds((current) => [...new Set([...current, ...ids])])}
            onDone={() => setShowUploader(false)}
          />
        ) : null}
      </section>

      {formError ? (
        <p className="text-sm text-destructive" role="alert" data-testid="amendment-report-error">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="submit" form="amendment-report-form" className="min-h-12 w-full sm:w-auto" disabled={formState.isSubmitting} data-testid="amendment-report-submit">
          {formState.isSubmitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {formState.isSubmitting ? t('submitting') : t('submitReport')}
        </Button>
      </div>
    </div>
  );
}
