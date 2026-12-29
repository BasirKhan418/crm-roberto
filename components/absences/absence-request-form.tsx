'use client';

import { useRef, useState, type FormEvent } from 'react';

import { CameraIcon, Loader2Icon, PaperclipIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { hrCount } from '@/components/hr/shared';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { uploadPrivateFile } from '@/hooks/private-upload';
import { useIsMobile } from '@/hooks/use-mobile';
import type { AbsenceConflictItem } from '@/hooks/useAbsences';
import { fetchJson } from '@/hooks/useCustomFields';
import { ABSENCE_TYPES, type AbsenceType } from '@/lib/absences/constants';
import { isDayString } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';

const ATTACHMENT_ACCEPT = 'application/pdf,image/jpeg,image/png,image/heic,.heic';

/**
 * M05/F2: new absence request (sheet on desktop, drawer on phones). Shows the working-days count; an optional
 * attachment (sick note) is uploaded privately first. Managers (absences:manage) may record it for someone else and
 * record a sickness directly as approved (M05-D9). Phones get a second "Take a photo" button (capture), the file
 * button keeps PDFs pickable (M05-D34).
 */
export function AbsenceRequestForm({
  open,
  onOpenChange,
  today,
  people,
  currentUserId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: string;
  /** Members a manager can record for (null = own requests only). */
  people: Array<{ _id: string; name: string }> | null;
  currentUserId: string;
  onSaved: (conflicts: AbsenceConflictItem[]) => void;
}) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `absences.ui.${key}`, vars);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<AbsenceType>('holiday');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [halfDayStart, setHalfDayStart] = useState(false);
  const [halfDayEnd, setHalfDayEnd] = useState(false);
  const [reason, setReason] = useState('');
  const [userId, setUserId] = useState(currentUserId);
  const [approveNow, setApproveNow] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onBehalf = Boolean(people) && userId !== currentUserId;
  const validRange = isDayString(startDate) && isDayString(endDate) && endDate >= startDate;
  // Counted by the server, for the week and the public holidays of the person: the figure the saved request will show.
  const { data: counted } = useSWR<{ days: number }>(
    open && validRange ? `/api/absences/days?${new URLSearchParams({ startDate, endDate, halfDayStart: String(halfDayStart), halfDayEnd: String(startDate !== endDate && halfDayEnd), ...(onBehalf ? { userId } : {}) })}` : null,
    fetchJson,
    { revalidateOnFocus: false, keepPreviousData: true }
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError(null);
    let attachment: { storageKey: string; fileName: string; mimeType: string; sizeBytes: number } | null = null;
    if (file) {
      const uploaded = await uploadPrivateFile('/api/absences/upload-presign', file);
      if (!uploaded.ok) {
        setSaving(false);
        setErrors({ attachment: apiMessageText(locale, uploaded.message) });
        return;
      }
      attachment = { storageKey: uploaded.storageKey, fileName: uploaded.fileName, mimeType: uploaded.mimeType, sizeBytes: uploaded.sizeBytes };
    }
    const result = await sendBusinessRequest<{ conflicts?: AbsenceConflictItem[] }>('/api/absences', 'POST', {
      type,
      startDate,
      endDate,
      halfDayStart,
      halfDayEnd: startDate === endDate ? false : halfDayEnd,
      reason,
      attachment,
      ...(onBehalf ? { userId, ...(type === 'sickness' && approveNow ? { status: 'approved' } : {}) } : {}),
    });
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('requestSent'));
    onSaved(result.data.conflicts ?? []);
    onOpenChange(false);
  }

  const fieldError = (name: string) =>
    errors[name] ? (
      <p className="text-xs text-red-700 dark:text-red-300" id={`absence-${name}-error`}>
        {errors[name]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={t('newTitle')} description={t('newDescription')} testId="absence-form">
      <form className="space-y-3" onSubmit={submit} noValidate>
        {people ? (
          <div className="space-y-1.5">
            <Label htmlFor="absence-person">{t('person')}</Label>
            <select id="absence-person" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={userId} onChange={(event) => setUserId(event.target.value)} data-testid="absence-person">
              {people.map((person) => (
                <option key={person._id} value={person._id}>
                  {person._id === currentUserId ? t('me', { name: person.name }) : person.name}
                </option>
              ))}
            </select>
            {fieldError('userId')}
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="absence-type">{t('type')}</Label>
          <select id="absence-type" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={type} onChange={(event) => setType(event.target.value as AbsenceType)} data-testid="absence-type">
            {ABSENCE_TYPES.map((value) => (
              <option key={value} value={value}>
                {translate(locale, `absences.types.${value}`)}
              </option>
            ))}
          </select>
          {fieldError('type')}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="absence-start">{t('from')}</Label>
            <Input id="absence-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} aria-describedby={errors.startDate ? 'absence-startDate-error' : undefined} data-testid="absence-start" />
            {fieldError('startDate')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="absence-end">{t('to')}</Label>
            <Input id="absence-end" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} aria-describedby={errors.endDate ? 'absence-endDate-error' : undefined} data-testid="absence-end" />
            {fieldError('endDate')}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox id="absence-half-start" checked={halfDayStart} onCheckedChange={(value) => setHalfDayStart(value === true)} />
            <Label htmlFor="absence-half-start" className="font-normal">
              {startDate === endDate ? t('halfDaySingle') : t('halfDayStart')}
            </Label>
          </div>
          {startDate !== endDate ? (
            <div className="flex min-h-11 items-center gap-2">
              <Checkbox id="absence-half-end" checked={halfDayEnd} onCheckedChange={(value) => setHalfDayEnd(value === true)} />
              <Label htmlFor="absence-half-end" className="font-normal">
                {t('halfDayEnd')}
              </Label>
            </div>
          ) : null}
        </div>
        {fieldError('halfDayEnd')}
        <p className="text-sm font-medium" aria-live="polite" data-testid="absence-working-days">
          {validRange && counted ? hrCount(locale, 'absences.days', counted.days) : '\u00a0'}
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="absence-reason">{t('reason')}</Label>
          <Textarea id="absence-reason" rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} data-testid="absence-reason" />
          {fieldError('reason')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="absence-file">{t('attachment')}</Label>
          <input
            id="absence-file"
            ref={fileRef}
            type="file"
            accept={ATTACHMENT_ACCEPT}
            className="sr-only"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            data-testid="absence-file"
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          {file ? (
            <div className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
              <PaperclipIcon className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('removeAttachment')} onClick={() => setFile(null)}>
                <XIcon className="size-4" aria-hidden />
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => fileRef.current?.click()}>
                <PaperclipIcon className="size-4" aria-hidden />
                {t('chooseFile')}
              </Button>
              {isMobile ? (
                <Button type="button" variant="outline" className="min-h-11" onClick={() => cameraRef.current?.click()}>
                  <CameraIcon className="size-4" aria-hidden />
                  {t('takePhoto')}
                </Button>
              ) : null}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('attachmentHint')}</p>
          {fieldError('attachment')}
        </div>
        {onBehalf && type === 'sickness' ? (
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox id="absence-approve-now" checked={approveNow} onCheckedChange={(value) => setApproveNow(value === true)} />
            <Label htmlFor="absence-approve-now" className="font-normal">
              {t('approveNow')}
            </Label>
          </div>
        ) : null}
        {formError && Object.keys(errors).length === 0 ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="absence-form-error">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="absence-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('submit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
