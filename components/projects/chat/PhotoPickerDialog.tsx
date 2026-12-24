'use client';

import { useState, type RefObject } from 'react';

import { CheckIcon, GlobeIcon, ImageIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectPhotos, type ProjectPhotoItem } from '@/hooks/useProjectPhotos';
import { MAX_MEDIA_PER_MESSAGE } from '@/lib/chat/constants';
import type { UiLocale } from '@/lib/chat/ui-format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type PickedPhoto = Pick<ProjectPhotoItem, '_id' | 'title' | 'sharedExternally'>;

/**
 * M06/F4: "Share project photos" picker (GET /api/projects/[id]/media?kind=photo). In an external conversation a
 * photo is visible to the external participants only when it is shared externally: a photo that is not yet shared
 * can be picked only by a projectMedia:manage user (it is shared when the message is sent), otherwise it is disabled.
 */
export function PhotoPickerDialog({
  projectId,
  locale,
  external,
  canShareExternally,
  initial,
  onConfirm,
  onClose,
  returnFocusRef,
}: {
  projectId: string;
  locale: UiLocale;
  external: boolean;
  canShareExternally: boolean;
  initial: PickedPhoto[];
  onConfirm: (photos: PickedPhoto[]) => void;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const [page, setPage] = useState(1);
  const { photos, totalPages, isLoading, error, mutate } = useProjectPhotos(projectId, page);
  const [selected, setSelected] = useState<Map<string, PickedPhoto>>(() => new Map(initial.map((photo) => [photo._id, photo])));

  const toggle = (photo: ProjectPhotoItem) => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(photo._id)) next.delete(photo._id);
      else if (next.size < MAX_MEDIA_PER_MESSAGE) next.set(photo._id, { _id: photo._id, title: photo.title, sharedExternally: photo.sharedExternally });
      return next;
    });
  };

  return (
    <Dialog guard={false} open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
        data-testid="chat-photo-picker"
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('photoPickerTitle')}</DialogTitle>
          <DialogDescription>{external ? (canShareExternally ? t('photoPickerExternalManage') : t('photoPickerExternal')) : t('photoPickerDescription', { max: MAX_MEDIA_PER_MESSAGE })}</DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="space-y-2">
            <ErrorMessage message={error.message} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading && !photos ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" role="status" aria-label={t('loadingPhotos')}>
            {Array.from({ length: 10 }, (_, index) => (
              <Skeleton key={index} className="aspect-square w-full" />
            ))}
          </div>
        ) : !photos || photos.length === 0 ? (
          <EmptyState message={t('noPhotos')} />
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {photos.map((photo) => {
              const isSelected = selected.has(photo._id);
              const blocked = external && !photo.sharedExternally && !canShareExternally;
              const label = photo.title || t('untitledPhoto');
              return (
                <li key={photo._id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    disabled={blocked || (!isSelected && selected.size >= MAX_MEDIA_PER_MESSAGE)}
                    onClick={() => toggle(photo)}
                    className={cn(
                      'relative block aspect-square w-full overflow-hidden rounded-md border-2 bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed',
                      isSelected ? 'border-primary' : 'border-transparent'
                    )}
                    data-testid={`chat-photo-option-${photo._id}`}
                  >
                    <span className="sr-only">
                      {label}
                      {external ? `, ${photo.sharedExternally ? t('photoShared') : t('photoNotShared')}` : ''}
                    </span>
                    {photo.urls.thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element -- presigned 302 URL of a private object.
                      <img src={photo.urls.thumb} alt="" loading="lazy" className={cn('size-full object-cover', blocked ? 'grayscale' : '')} />
                    ) : (
                      <span className="flex size-full items-center justify-center text-muted-foreground">
                        <ImageIcon className="size-6" aria-hidden />
                      </span>
                    )}
                    {isSelected ? (
                      <span className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-hidden>
                        <CheckIcon className="size-4" />
                      </span>
                    ) : null}
                    {external && photo.sharedExternally ? (
                      <span className="absolute bottom-1 left-1 flex size-6 items-center justify-center rounded-full bg-background text-foreground shadow" aria-hidden>
                        <GlobeIcon className="size-3.5" />
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {totalPages > 1 ? (
          <div className="flex items-center justify-between gap-2 text-sm">
            <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              {t('previousPage')}
            </Button>
            <span>{t('pageOf', { page, total: totalPages })}</span>
            <Button type="button" variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>
              {t('nextPage')}
            </Button>
          </div>
        ) : null}
        <DialogFooter className="gap-2">
          <p className="mr-auto self-center text-sm text-muted-foreground" aria-live="polite">
            {t('photosSelected', { count: selected.size })}
          </p>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => onConfirm([...selected.values()])} data-testid="chat-photo-picker-confirm">
            {t('addPhotos')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
