'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon, RefreshCwIcon } from 'lucide-react';
import { toast } from 'sonner';

import { CompletionPhotoPicker, type PhotoGroups } from '@/components/projects/completion/CompletionPhotoPicker';
import { CompletionReservationsEditor, type ReservationDraft } from '@/components/projects/completion/CompletionReservationsEditor';
import { CompletionAmendmentList, CompletionSection, CompletionWorkTable, completionT } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { completionApi, type CompletionReport } from '@/hooks/useCompletionReports';
import { COMPLETION_MEDIA_MAX, COMPLETION_TEXT_MAX } from '@/lib/construction/constants';
import type { TranslationLocale } from '@/lib/i18n/messages';
import { updateCompletionReportSchema } from '@/validators/completion-report.schema';

type FormState = { completionDate: string; summary: string; customerComments: string; mediaIds: string[]; reservations: ReservationDraft[] };

function initialState(report: CompletionReport): FormState {
  return {
    completionDate: report.completionDate ?? '',
    summary: report.summary ?? '',
    customerComments: report.customerComments ?? '',
    mediaIds: report.mediaIds,
    reservations: report.reservations.map((reservation) => ({
      key: reservation._id,
      _id: reservation._id,
      description: reservation.description,
      dueDate: reservation.dueDate ?? '',
      mediaIds: reservation.mediaIds,
    })),
  };
}

function bodyOf(state: FormState) {
  return {
    completionDate: state.completionDate,
    summary: state.summary,
    customerComments: state.customerComments,
    mediaIds: state.mediaIds,
    reservations: state.reservations.map((row) => ({ ...(row._id ? { _id: row._id } : {}), description: row.description, dueDate: row.dueDate, mediaIds: row.mediaIds })),
  };
}

/**
 * M07/F4: editor of a DRAFT report (completion:edit). One form, one save (PATCH, validated with the API's
 * updateCompletionReportSchema); the work snapshot is read-only and refreshed from the work items on demand. Remount
 * it with key={report.updatedAt} so a saved / refreshed report resets the form. `onDirtyChange` lets the tab block the
 * signing / sending actions until the changes are saved.
 */
export function CompletionDraftEditor({
  projectId,
  report,
  groups,
  locale,
  onSaved,
  onDirtyChange,
}: {
  projectId: string;
  report: CompletionReport;
  groups: PhotoGroups;
  locale: TranslationLocale;
  onSaved: () => Promise<unknown> | void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = completionT(locale);
  const [initial] = useState(() => initialState(report));
  const [state, setState] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const change = (patch: Partial<FormState>) => {
    const next = { ...state, ...patch };
    setState(next);
    onDirtyChange(JSON.stringify(bodyOf(next)) !== JSON.stringify(bodyOf(initial)));
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const check = updateCompletionReportSchema.safeParse(bodyOf(state));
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
    const result = await completionApi.update(projectId, report._id, check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('saved'));
    onDirtyChange(false);
    await onSaved();
  }

  async function refreshSnapshot() {
    setRefreshing(true);
    const result = await completionApi.update(projectId, report._id, { refreshSnapshot: true });
    setRefreshing(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('work.refreshed'));
    await onSaved();
  }

  const fieldError = (name: string) =>
    errors[name] ? (
      <p id={`completion-${name}-error`} className="text-sm text-destructive">
        {errors[name]}
      </p>
    ) : null;

  return (
    <form className="space-y-6" onSubmit={save} noValidate data-testid="completion-editor">
      <div className="grid gap-4 md:grid-cols-[12rem_1fr]">
        <div className="space-y-1">
          <Label htmlFor="completion-date">{t('fields.completionDate')}</Label>
          <Input
            id="completion-date"
            type="date"
            className="min-h-11 md:min-h-9"
            value={state.completionDate}
            onChange={(event) => change({ completionDate: event.target.value })}
            aria-invalid={errors.completionDate ? true : undefined}
            aria-describedby={errors.completionDate ? 'completion-completionDate-error' : undefined}
            data-testid="completion-date"
          />
          {fieldError('completionDate')}
        </div>
        <div className="space-y-1">
          <Label htmlFor="completion-summary">{t('fields.summary')}</Label>
          <Textarea
            id="completion-summary"
            rows={3}
            maxLength={COMPLETION_TEXT_MAX}
            value={state.summary}
            onChange={(event) => change({ summary: event.target.value })}
            aria-invalid={errors.summary ? true : undefined}
            aria-describedby={errors.summary ? 'completion-summary-error' : undefined}
            data-testid="completion-summary"
          />
          {fieldError('summary')}
        </div>
      </div>

      <CompletionSection
        title={t('work.title')}
        id="completion-work-heading"
        actions={
          <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-8" disabled={refreshing} onClick={() => void refreshSnapshot()} data-testid="completion-refresh-snapshot">
            {refreshing ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <RefreshCwIcon className="size-4" aria-hidden />}
            {t('work.refresh')}
          </Button>
        }
      >
        <p className="text-xs text-muted-foreground">{t('work.snapshotHint')}</p>
        <CompletionWorkTable lines={report.workSnapshot} locale={locale} idPrefix="completion" />
      </CompletionSection>

      <CompletionSection title={t('amendments.title')} id="completion-amendments-heading">
        <CompletionAmendmentList lines={report.amendmentSnapshot} locale={locale} />
      </CompletionSection>

      <CompletionSection title={t('photos.title')} id="completion-photos-heading">
        <CompletionPhotoPicker groups={groups} selected={state.mediaIds} onChange={(mediaIds) => change({ mediaIds })} max={COMPLETION_MEDIA_MAX} locale={locale} idPrefix="completion-photo" />
        {fieldError('mediaIds')}
      </CompletionSection>

      <CompletionSection title={t('reservations.title')} id="completion-reservations-heading">
        <CompletionReservationsEditor value={state.reservations} onChange={(reservations) => change({ reservations })} groups={groups} errors={errors} locale={locale} />
      </CompletionSection>

      <div className="space-y-1">
        <Label htmlFor="completion-comments">{t('fields.customerComments')}</Label>
        <Textarea
          id="completion-comments"
          rows={3}
          maxLength={COMPLETION_TEXT_MAX}
          value={state.customerComments}
          onChange={(event) => change({ customerComments: event.target.value })}
          aria-invalid={errors.customerComments ? true : undefined}
          data-testid="completion-comments"
        />
        {fieldError('customerComments')}
      </div>

      {formError ? <ErrorMessage message={formError} /> : null}
      <div className="sticky bottom-0 -mx-1 flex justify-end border-t bg-background/95 px-1 py-3">
        <Button type="submit" className="min-h-12 w-full md:min-h-9 md:w-auto" disabled={saving} data-testid="completion-save">
          {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
