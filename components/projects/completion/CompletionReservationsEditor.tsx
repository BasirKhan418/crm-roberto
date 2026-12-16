'use client';

import { useState } from 'react';

import { PlusIcon, Trash2Icon } from 'lucide-react';

import { CompletionPhotoPicker, type PhotoGroups } from '@/components/projects/completion/CompletionPhotoPicker';
import { useCompletionT } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { TranslationLocale } from '@/lib/i18n/messages';
import { COMPLETION_RESERVATION_MEDIA_MAX, COMPLETION_RESERVATION_TEXT_MAX, COMPLETION_RESERVATIONS_MAX } from '@/validators/completion-report.schema';

export type ReservationDraft = { key: string; _id?: string; description: string; dueDate: string; mediaIds: string[] };

let draftKey = 0;
export const newReservationKey = () => `new-${(draftKey += 1)}`;

/**
 * M07/F4: reservations of a DRAFT report (description, due date, up to 10 photos each). The whole list is sent on save
 * (PATCH replaces it; existing reservations keep their id).
 */
export function CompletionReservationsEditor({
  value,
  onChange,
  groups,
  errors,
  locale,
}: {
  value: ReservationDraft[];
  onChange: (next: ReservationDraft[]) => void;
  groups: PhotoGroups;
  errors: Record<string, string>;
  locale: TranslationLocale;
}) {
  const t = useCompletionT(locale);
  const [photosOpen, setPhotosOpen] = useState<string | null>(null);
  const update = (key: string, patch: Partial<ReservationDraft>) => onChange(value.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-3">
      {value.length === 0 ? <p className="text-sm text-muted-foreground">{t('reservations.none')}</p> : null}
      <ol className="space-y-3">
        {value.map((row, index) => {
          const number = index + 1;
          const base = `completion-reservation-${index}`;
          const descriptionError = errors[`reservations.${index}.description`];
          const dueError = errors[`reservations.${index}.dueDate`];
          return (
            <li key={row.key} className="space-y-3 rounded-md border p-3" data-testid={base}>
              <div className="space-y-1">
                <Label htmlFor={`${base}-description`}>{t('reservations.description', { number })}</Label>
                <Textarea
                  id={`${base}-description`}
                  value={row.description}
                  maxLength={COMPLETION_RESERVATION_TEXT_MAX}
                  rows={2}
                  onChange={(event) => update(row.key, { description: event.target.value })}
                  aria-invalid={descriptionError ? true : undefined}
                  aria-describedby={descriptionError ? `${base}-description-error` : undefined}
                  data-testid={`${base}-description`}
                />
                {descriptionError ? (
                  <p id={`${base}-description-error`} className="text-sm text-destructive">
                    {descriptionError}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor={`${base}-due`}>{t('reservations.dueDate')}</Label>
                  <Input
                    id={`${base}-due`}
                    type="date"
                    className="min-h-11 w-44 md:min-h-9"
                    value={row.dueDate}
                    onChange={(event) => update(row.key, { dueDate: event.target.value })}
                    aria-invalid={dueError ? true : undefined}
                    data-testid={`${base}-due`}
                  />
                  {dueError ? <p className="text-sm text-destructive">{dueError}</p> : null}
                </div>
                <Button type="button" variant="outline" className="min-h-11 md:min-h-9" aria-expanded={photosOpen === row.key} onClick={() => setPhotosOpen((current) => (current === row.key ? null : row.key))} data-testid={`${base}-photos-toggle`}>
                  {t('reservations.photos', { count: row.mediaIds.length })}
                </Button>
                <Button type="button" variant="ghost" className="min-h-11 text-destructive md:min-h-9" onClick={() => onChange(value.filter((entry) => entry.key !== row.key))} data-testid={`${base}-remove`}>
                  <Trash2Icon className="size-4" aria-hidden />
                  {t('reservations.remove')}
                  <span className="sr-only">{` ${t('reservations.numbered', { number })}`}</span>
                </Button>
              </div>
              {photosOpen === row.key ? (
                <CompletionPhotoPicker
                  groups={groups}
                  selected={row.mediaIds}
                  onChange={(mediaIds) => update(row.key, { mediaIds })}
                  max={COMPLETION_RESERVATION_MEDIA_MAX}
                  locale={locale}
                  idPrefix={`${base}-photo`}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
      {value.length < COMPLETION_RESERVATIONS_MAX ? (
        <Button type="button" variant="outline" className="min-h-11 md:min-h-9" onClick={() => onChange([...value, { key: newReservationKey(), description: '', dueDate: '', mediaIds: [] }])} data-testid="completion-reservation-add">
          <PlusIcon className="size-4" aria-hidden />
          {t('reservations.add')}
        </Button>
      ) : null}
    </div>
  );
}
