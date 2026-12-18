'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon, RefreshCwIcon } from 'lucide-react';
import { toast } from 'sonner';

import { AssistedReportButton } from '@/components/garage/AssistedReportButton';
import { appendDictation, DictationButton } from '@/components/garage/DictationButton';
import { CompletionPhotoPicker, type PhotoGroups } from '@/components/projects/completion/CompletionPhotoPicker';
import { CompletionReservationsEditor, type ReservationDraft } from '@/components/projects/completion/CompletionReservationsEditor';
import { CompletionAmendmentList, CompletionSection, CompletionWorkTable, useCompletionT } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { completionApi, type CompletionReport } from '@/hooks/useCompletionReports';
import { COMPLETION_MEDIA_MAX, COMPLETION_TEXT_MAX } from '@/lib/construction/constants';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { updateCompletionReportSchema } from '@/validators/completion-report.schema';

type GarageState = { finalMileageKm: string; testDrive: '' | 'yes' | 'no'; testDriveNotes: string; keysHandedOver: '' | 'yes' | 'no'; recommendations: string };
type FormState = { completionDate: string; summary: string; customerComments: string; mediaIds: string[]; reservations: ReservationDraft[]; garage: GarageState | null };

function initialState(report: CompletionReport, garage: boolean): FormState {
  return {
    garage: garage
      ? {
          finalMileageKm: report.garage?.finalMileageKm != null ? String(report.garage.finalMileageKm) : '',
          testDrive: report.garage?.testDrive == null ? '' : report.garage.testDrive ? 'yes' : 'no',
          testDriveNotes: report.garage?.testDriveNotes ?? '',
          keysHandedOver: report.garage?.keysHandedOver == null ? '' : report.garage.keysHandedOver ? 'yes' : 'no',
          recommendations: report.garage?.recommendations ?? '',
        }
      : null,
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
    ...(state.garage
      ? {
          garage: {
            finalMileageKm: state.garage.finalMileageKm.trim() === '' ? null : Number(state.garage.finalMileageKm.replace(/\s/g, '')),
            testDrive: state.garage.testDrive === '' ? null : state.garage.testDrive === 'yes',
            testDriveNotes: state.garage.testDriveNotes,
            keysHandedOver: state.garage.keysHandedOver === '' ? null : state.garage.keysHandedOver === 'yes',
            recommendations: state.garage.recommendations,
          },
        }
      : {}),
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
  const t = useCompletionT(locale);
  const { user } = useAuthMe();
  const garageMode = usesVehicles(user);
  const tg = (key: string) => translate(locale, `garage.completion.${key}`);
  const [initial] = useState(() => initialState(report, garageMode));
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

      {state.garage ? (
        <CompletionSection title={tg('section')} id="completion-garage-heading">
          <div className="grid gap-3 sm:grid-cols-2" data-testid="completion-garage">
            <div className="space-y-1">
              <Label htmlFor="completion-final-mileage">{tg('finalMileage')}</Label>
              <Input
                id="completion-final-mileage"
                inputMode="numeric"
                value={state.garage.finalMileageKm}
                onChange={(event) => change({ garage: { ...state.garage!, finalMileageKm: event.target.value } })}
                aria-invalid={errors['garage.finalMileageKm'] ? true : undefined}
                data-testid="completion-final-mileage"
              />
              {fieldError('garage.finalMileageKm')}
            </div>
            <div className="space-y-1">
              <Label htmlFor="completion-test-drive">{tg('testDrive')}</Label>
              <select
                id="completion-test-drive"
                className="h-12 w-full rounded-md border bg-background px-2 text-sm md:h-9"
                value={state.garage.testDrive}
                onChange={(event) => change({ garage: { ...state.garage!, testDrive: event.target.value as GarageState['testDrive'] } })}
                data-testid="completion-test-drive"
              >
                <option value="">{tg('testDriveUnknown')}</option>
                <option value="yes">{tg('testDriveDone')}</option>
                <option value="no">{tg('testDriveNotDone')}</option>
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="completion-test-drive-notes">{tg('testDriveNotes')}</Label>
              <Input id="completion-test-drive-notes" maxLength={2000} value={state.garage.testDriveNotes} onChange={(event) => change({ garage: { ...state.garage!, testDriveNotes: event.target.value } })} />
            </div>
            {/* Garage QA report 18 Dec 2026 (G1): keys handed back to the customer. */}
            <div className="space-y-1">
              <Label htmlFor="completion-keys">{tg('keysHandedOver')}</Label>
              <select
                id="completion-keys"
                className="h-12 w-full rounded-md border bg-background px-2 text-sm md:h-9"
                value={state.garage.keysHandedOver}
                onChange={(event) => change({ garage: { ...state.garage!, keysHandedOver: event.target.value as GarageState['keysHandedOver'] } })}
                data-testid="completion-keys"
              >
                <option value="">{tg('testDriveUnknown')}</option>
                <option value="yes">{tg('keysYes')}</option>
                <option value="no">{tg('keysNo')}</option>
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="completion-recommendations">{tg('recommendations')}</Label>
                <div className="flex flex-wrap gap-2">
                  <AssistedReportButton projectId={projectId} testDriveNotes={state.garage.testDriveNotes} onText={(text) => change({ garage: { ...state.garage!, recommendations: appendDictation(state.garage!.recommendations, text).slice(0, COMPLETION_TEXT_MAX) } })} />
                  <DictationButton projectId={projectId} onText={(text) => change({ garage: { ...state.garage!, recommendations: appendDictation(state.garage!.recommendations, text).slice(0, COMPLETION_TEXT_MAX) } })} />
                </div>
              </div>
              <Textarea
                id="completion-recommendations"
                rows={3}
                maxLength={COMPLETION_TEXT_MAX}
                placeholder={tg('recommendationsPlaceholder')}
                value={state.garage.recommendations}
                onChange={(event) => change({ garage: { ...state.garage!, recommendations: event.target.value } })}
                data-testid="completion-recommendations"
              />
            </div>
          </div>
        </CompletionSection>
      ) : null}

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
