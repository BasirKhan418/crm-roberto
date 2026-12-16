'use client';

import { CheckIcon, ImageIcon } from 'lucide-react';

import { useCompletionT } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import type { useCompletionPhotoGroups } from '@/hooks/useCompletionReports';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { mediaTitle, type MediaItem } from '@/lib/media/ui-gallery';
import { cn } from '@/lib/utils';

export type PhotoGroups = ReturnType<typeof useCompletionPhotoGroups>;

/** One selectable photo: a real checkbox (keyboard + screen readers) over the thumbnail. */
function PhotoToggle({ item, checked, disabled, onToggle, locale, idPrefix }: { item: MediaItem; checked: boolean; disabled: boolean; onToggle: () => void; locale: TranslationLocale; idPrefix: string }) {
  const t = useCompletionT(locale);
  const id = `${idPrefix}-${item._id}`;
  const name = mediaTitle(locale, item) || t('photos.untitled');
  return (
    <li className="min-w-0">
      <input id={id} type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={onToggle} data-testid={`${idPrefix}-${item._id}`} />
      <label
        htmlFor={id}
        className={cn(
          'relative block aspect-square cursor-pointer overflow-hidden rounded-md border-2 bg-muted peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 peer-disabled:cursor-not-allowed',
          checked ? 'border-primary' : 'border-transparent'
        )}
      >
        <span className="sr-only">{t('photos.select', { name })}</span>
        {item.urls.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), lazy
          <img src={item.urls.thumb} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center text-muted-foreground">
            <ImageIcon className="size-6" aria-hidden />
          </span>
        )}
        {checked ? (
          <span className="absolute top-1 right-1 rounded-full bg-primary p-0.5 text-primary-foreground">
            <CheckIcon className="size-4" aria-hidden />
          </span>
        ) : null}
      </label>
    </li>
  );
}

function ReadOnlyPhoto({ item, locale }: { item: MediaItem; locale: TranslationLocale }) {
  const t = useCompletionT(locale);
  const name = mediaTitle(locale, item) || t('photos.untitled');
  return (
    <li className="aspect-square min-w-0 overflow-hidden rounded-md bg-muted">
      {item.urls.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), lazy
        <img src={item.urls.thumb} alt={name} loading="lazy" decoding="async" className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center p-1 text-center text-xs text-muted-foreground">{name}</span>
      )}
    </li>
  );
}

/**
 * M07/F4: photo picker grouped Before / During / After (project photos, newest first). `max` caps the selection (60 for
 * the report, 10 for a reservation): unselected photos are disabled once it is reached.
 */
export function CompletionPhotoPicker({
  groups,
  selected,
  onChange,
  max,
  locale,
  idPrefix,
  readOnly = false,
}: {
  groups: PhotoGroups;
  selected: string[];
  onChange: (next: string[]) => void;
  max: number;
  locale: TranslationLocale;
  idPrefix: string;
  readOnly?: boolean;
}) {
  const t = useCompletionT(locale);
  const chosen = new Set(selected);
  const full = selected.length >= max;
  const toggle = (id: string) => onChange(chosen.has(id) ? selected.filter((value) => value !== id) : [...selected, id]);

  if (groups.error && groups.groups.every((group) => !group.photos)) {
    return (
      <div className="space-y-2" data-testid={`${idPrefix}-picker`} data-state="error">
        <ErrorMessage message={t('photos.loadFailed')} />
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={groups.retry}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (groups.isLoading) {
    return (
      <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6" role="status" aria-label={t('photos.loading')} data-testid={`${idPrefix}-picker`} data-state="loading">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="aspect-square w-full rounded-md" />
        ))}
      </div>
    );
  }
  if (groups.groups.every((group) => (group.photos ?? []).length === 0)) {
    return (
      <div data-testid={`${idPrefix}-picker`} data-state="empty">
        <EmptyState message={t('photos.none')} />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid={`${idPrefix}-picker`} data-state="ready">
      <p className="text-sm" aria-live="polite" data-testid={`${idPrefix}-count`}>
        {readOnly ? t('photos.count', { count: selected.length }) : t('photos.selectedCount', { count: selected.length, max })}
      </p>
      {groups.groups.map((group) => {
        const photos = (group.photos ?? []).filter((item) => !readOnly || chosen.has(item._id));
        const headingId = `${idPrefix}-${group.phase}-heading`;
        const selectedInGroup = (group.photos ?? []).filter((item) => chosen.has(item._id)).length;
        return (
          <section key={group.phase} aria-labelledby={headingId} className="space-y-2">
            <h4 id={headingId} className="flex items-baseline justify-between gap-2 text-sm font-medium">
              <span>{translate(locale, `projectMedia.ui.phases.${group.phase}`)}</span>
              <span className="text-xs font-normal text-muted-foreground">{t('photos.groupCount', { selected: selectedInGroup, total: group.photos?.length ?? 0 })}</span>
            </h4>
            {photos.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('photos.noneInPhase')}</p>
            ) : (
              <ul className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-8">
                {photos.map((item) =>
                  readOnly ? (
                    <ReadOnlyPhoto key={item._id} item={item} locale={locale} />
                  ) : (
                  <PhotoToggle
                    key={item._id}
                    item={item}
                    checked={chosen.has(item._id)}
                    disabled={full && !chosen.has(item._id)}
                    onToggle={() => toggle(item._id)}
                    locale={locale}
                    idPrefix={idPrefix}
                  />
                  )
                )}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
