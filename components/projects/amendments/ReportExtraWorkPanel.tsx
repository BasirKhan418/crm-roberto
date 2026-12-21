'use client';

import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm, useWatch, type Resolver } from 'react-hook-form';

import { AlertTriangleIcon, ImageIcon, Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { CatalogueSearchInput } from '@/components/catalogue/CatalogueSearchInput';
import { useLocale } from '@/components/providers/locale-provider';
import { MediaUploader } from '@/components/projects/media/MediaUploader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { reportAmendment } from '@/hooks/useProjectAmendments';
import { useAuthMe } from '@/hooks/useAuthMe';
import { newLineKey, suggestedLineBodies, suggestedLineTotal, type SuggestedLineText } from '@/lib/construction/ui-amendments';
import { useAmendmentUiText } from '@/components/projects/amendments/amendment-shared';
import { translate } from '@/lib/i18n/messages';
import { toDecimalText } from '@/lib/materials/ui-format';
import { hasModuleActionAccess } from '@/lib/route-access';
import { formatEuros } from '@/lib/tenders/pricing';
import { cn } from '@/lib/utils';
import { reportAmendmentSchema } from '@/validators/amendment.schema';

/** The API schema's title + description (react-hook-form validates with the SAME rules as POST …/amendments/report). */
const formSchema = reportAmendmentSchema.pick({ title: true, description: true });
type FormValues = { title: string; description: string | null; lines: SuggestedLineText[] };

/** Client spec 21 Dec 2026 §3.1: an overrun opens the report with its line (description, unit, extra quantity). */
export type ExtraWorkPrefill = { description: string; unit: string | null; quantity: number | null; workItemId: string | null };

/**
 * M07/F2: "Report extra work" (from /field and from the project's Progress / Amendments tabs): title,
 * description, photos (the M06 uploader; the created media ids are attached), suggested lines.
 * Client spec 21 Dec 2026 §3.4: each line's description searches the catalogues (own + suppliers) and pre-fills the
 * unit and price; columns Description · Unité · Qté · PU HT · Total + grand total. The price columns only for a user
 * who may see prices (projectFinancials:view and « voir les prix »); otherwise the office prices the report. At least
 * one photo is recommended (never required). POST /api/projects/[id]/amendments/report → status "reported".
 */
export function ReportExtraWorkPanel({
  open,
  onOpenChange,
  projectId,
  projectLabel,
  prefill,
  onReported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectLabel?: string | null;
  prefill?: ExtraWorkPrefill | null;
  onReported?: () => void;
}) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={t('reportTitle')} description={projectLabel ? `${projectLabel} · ${t('reportDescription')}` : t('reportDescription')} testId="amendment-report-panel">
      {open ? (
        <ReportForm
          projectId={projectId}
          prefill={prefill ?? null}
          onDone={() => {
            onReported?.();
            onOpenChange(false);
          }}
        />
      ) : null}
    </ResponsivePanel>
  );
}

function ReportForm({ projectId, prefill, onDone }: { projectId: string; prefill: ExtraWorkPrefill | null; onDone: () => void }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const { user } = useAuthMe();
  // §3.4: « voir les prix » — /api/me already removes projectFinancials for a user whose switch is off.
  const withPrices = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projectFinancials', action: 'view' });
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [showUploader, setShowUploader] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema) as unknown as Resolver<FormValues>,
    defaultValues: prefill
      ? {
          title: translate(locale, 'amendments.ui.overrunTitle', { description: prefill.description }),
          description: '',
          lines: [{ key: newLineKey(), description: prefill.description, unit: prefill.unit ?? '', quantityText: prefill.quantity ? toDecimalText(prefill.quantity, locale) : '', priceText: '', catalogueItemId: null, workItemId: prefill.workItemId }],
        }
      : { title: '', description: '', lines: [{ key: newLineKey(), description: '', unit: '', quantityText: '', priceText: '', catalogueItemId: null, workItemId: null }] },
  });
  const { register, handleSubmit, formState, control, setError, getValues, setValue } = form;
  const lines = useFieldArray({ control, name: 'lines', keyName: 'fieldKey' });
  const watched = useWatch({ control, name: 'lines' });
  const lineTotals = useMemo(() => (watched ?? []).map((line) => (withPrices ? suggestedLineTotal(line) : null)), [watched, withPrices]);
  const grandTotal = lineTotals.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const errorOf = (name: 'title' | 'description') => {
    const message = formState.errors[name]?.message;
    return message ? apiMessageText(locale, String(message)) : null;
  };

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    const suggested = suggestedLineBodies(getValues('lines'), { withPrices });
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
          <legend className="text-sm font-medium">{withPrices ? t('linesWithPrices') : t('suggestedLines')}</legend>
          {lines.fields.map((field, index) => {
            const total = lineTotals[index] ?? null;
            return (
              <div key={field.fieldKey} className={cn('grid grid-cols-2 gap-2 rounded-lg border p-2', withPrices ? 'sm:grid-cols-[1fr_4.5rem_5rem_6rem_6rem_auto]' : 'sm:grid-cols-[1fr_5rem_6rem_auto]')} data-testid={`amendment-report-line-${index}`}>
                <div className="col-span-2 space-y-1 sm:col-span-1">
                  <Label htmlFor={`amendment-report-line-${index}-description`}>{t('lineDescription')}</Label>
                  <Controller
                    control={control}
                    name={`lines.${index}.description` as const}
                    render={({ field: description }) => (
                      <CatalogueSearchInput
                        id={`amendment-report-line-${index}-description`}
                        value={description.value ?? ''}
                        onChange={(text) => {
                          description.onChange(text);
                          // Typed text no longer matches the catalogue item it came from.
                          setValue(`lines.${index}.catalogueItemId` as const, null);
                        }}
                        onPick={(hit) => {
                          description.onChange(hit.name);
                          setValue(`lines.${index}.unit` as const, hit.unit ?? getValues(`lines.${index}.unit` as const));
                          setValue(`lines.${index}.catalogueItemId` as const, hit.source === 'catalogue' ? hit.id : null);
                          if (withPrices && hit.unitPriceExclTax !== null) setValue(`lines.${index}.priceText` as const, toDecimalText(hit.unitPriceExclTax / 100, locale), { shouldDirty: true });
                        }}
                        locale={locale}
                        className="min-h-11"
                        testId={`amendment-report-line-${index}-description`}
                      />
                    )}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`amendment-report-line-${index}-unit`}>{t('lineUnit')}</Label>
                  <Input id={`amendment-report-line-${index}-unit`} className="min-h-11" maxLength={20} {...register(`lines.${index}.unit` as const)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`amendment-report-line-${index}-quantity`}>{t('lineQuantity')}</Label>
                  <Input id={`amendment-report-line-${index}-quantity`} className="min-h-11 text-right" inputMode="decimal" autoComplete="off" {...register(`lines.${index}.quantityText` as const)} data-testid={`amendment-report-line-${index}-quantity`} />
                </div>
                {withPrices ? (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor={`amendment-report-line-${index}-price`}>{t('linePrice')}</Label>
                      <Input id={`amendment-report-line-${index}-price`} className="min-h-11 text-right" inputMode="decimal" autoComplete="off" {...register(`lines.${index}.priceText` as const)} data-testid={`amendment-report-line-${index}-price`} />
                    </div>
                    <div className="space-y-1">
                      <span className="block text-sm font-medium">{t('lineTotal')}</span>
                      <p className="flex min-h-11 items-center justify-end text-sm font-medium tabular-nums" data-testid={`amendment-report-line-${index}-total`}>
                        {total !== null ? formatEuros(total) : '—'}
                      </p>
                    </div>
                  </>
                ) : null}
                <div className="col-span-2 flex items-end justify-end sm:col-span-1">
                  <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => lines.remove(index)} aria-label={t('removeSuggestedLine', { index: index + 1 })}>
                    <Trash2Icon className="size-4" aria-hidden />
                    <span className="sr-only">{t('removeSuggestedLine', { index: index + 1 })}</span>
                  </Button>
                </div>
              </div>
            );
          })}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => lines.append({ key: newLineKey(), description: '', unit: '', quantityText: '', priceText: '', catalogueItemId: null, workItemId: null })} data-testid="amendment-report-add-line">
              <PlusIcon className="size-4" aria-hidden />
              {t('addSuggestedLine')}
            </Button>
            {withPrices ? (
              <p className="text-sm font-semibold tabular-nums" data-testid="amendment-report-grand-total">
                {t('reportTotal', { amount: formatEuros(grandTotal) })}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{t('pricesByOffice')}</p>
            )}
          </div>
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
        {mediaIds.length === 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-amber-800 dark:text-amber-200" data-testid="amendment-report-photo-hint">
            <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
            {t('photoRecommended')}
          </p>
        ) : null}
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
