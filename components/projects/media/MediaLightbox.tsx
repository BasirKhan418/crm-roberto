'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type Resolver } from 'react-hook-form';

import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, FileIcon, Loader2Icon, PencilIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { notifyProjectMediaChanged } from '@/hooks/useProjectMedia';
import { translate } from '@/lib/i18n/messages';
import { PROJECT_MEDIA_COMMENT_MAX } from '@/lib/media/constants';
import { beforeAfterPair, canDeleteMediaItem, formatMediaInstant, mediaTitle, type MediaItem } from '@/lib/media/ui-gallery';
import { updateProjectMediaSchema } from '@/validators/project-media.schema';

export type MediaRights = { userId: string | null; canCreate: boolean; canEdit: boolean; canManage: boolean };

function CommentEditor({ item, projectId, onSaved, onCancel }: { item: MediaItem; projectId: string; onSaved: () => void; onCancel: () => void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projectMedia.ui.lightbox.${key}`);
  type Values = { comment: string };
  const { register, handleSubmit, formState, setError } = useForm<Values>({
    resolver: zodResolver(updateProjectMediaSchema) as unknown as Resolver<Values>,
    defaultValues: { comment: item.comment ?? '' },
  });
  const message = formState.errors.comment?.message;
  const submit = handleSubmit(async (values) => {
    const result = await sendBusinessRequest(`/api/projects/${projectId}/media/${item._id}`, 'PATCH', { comment: values.comment });
    if (!result.ok) {
      const fieldMessage = result.errors?.find((error) => error.field === 'comment')?.message;
      if (fieldMessage) setError('comment', { message: fieldMessage });
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('commentSaved'));
    onSaved();
  });
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-2" noValidate>
      <Label htmlFor="media-comment-input">{t('comment')}</Label>
      <Textarea
        id="media-comment-input"
        rows={3}
        maxLength={PROJECT_MEDIA_COMMENT_MAX}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? 'media-comment-input-error' : undefined}
        {...register('comment')}
        data-testid="media-comment-input"
      />
      {message ? (
        <p className="text-xs text-destructive" role="alert" id="media-comment-input-error">
          {apiMessageText(locale, String(message))}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={formState.isSubmitting} data-testid="media-comment-save">
          {formState.isSubmitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {formState.isSubmitting ? t('saving') : t('saveComment')}
        </Button>
      </div>
    </form>
  );
}

function Preview({ item, title }: { item: MediaItem; title: string }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projectMedia.ui.lightbox.${key}`);
  if (item.kind === 'comment') return null;
  // Client report 18 Dec 2026 I13: a photo whose original can be shown stays visible when its processing failed.
  if (item.processingStatus === 'failed' && !(item.kind === 'photo' && item.preview && item.urls.display)) {
    return (
      <p className="rounded-lg border border-amber-700 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100" data-testid="media-lightbox-failed">
        {t('failed')}
      </p>
    );
  }
  if (item.kind === 'photo' && item.urls.display) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- presigned, short-lived private URL (302), not optimisable by next/image
      <img
        src={item.urls.display}
        alt={title}
        width={item.file?.width ?? undefined}
        height={item.file?.height ?? undefined}
        decoding="async"
        className="mx-auto max-h-[60vh] w-auto max-w-full rounded-lg bg-muted object-contain"
        data-testid="media-lightbox-image"
      />
    );
  }
  if (item.kind === 'photo' && item.processingStatus === 'pending') {
    return (
      <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg bg-muted p-4 text-center text-sm" data-testid="media-lightbox-processing">
        <Loader2Icon className="size-6 animate-spin" aria-hidden />
        {t('processing')}
      </div>
    );
  }
  if (item.kind === 'video' && item.urls.original) {
    return <video controls preload="none" src={item.urls.original} className="mx-auto max-h-[60vh] w-full rounded-lg bg-black" aria-label={title} data-testid="media-lightbox-video" />;
  }
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg bg-muted p-4 text-center text-sm">
      <FileIcon className="size-8" aria-hidden />
      <span className="break-all">{item.file?.originalName ?? title}</span>
      <span className="text-muted-foreground">{t('noPreview')}</span>
    </div>
  );
}

/**
 * M06/F3: lightbox of one media item (Dialog; Escape closes; focus returns to the opener): display image, video or
 * file, "Download original", details, comment (edit with projectMedia:edit), before/after compare when the item's
 * work item has both phases among the loaded items, "Share externally" (projectMedia:manage), "Retry processing"
 * for a failed item (manage), delete (manage, or the uploader within 24 h). ←/→ move between loaded items.
 */
export function MediaLightbox({
  projectId,
  item,
  loading,
  missing,
  items,
  workItemLabel,
  rights,
  previousId,
  nextId,
  onNavigate,
  onClose,
}: {
  projectId: string;
  item: MediaItem | null;
  loading: boolean;
  missing: boolean;
  items: readonly MediaItem[];
  workItemLabel: (id: string | null) => string | null;
  rights: MediaRights;
  previousId: string | null;
  nextId: string | null;
  onNavigate: (id: string) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.lightbox.${key}`, vars);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [compare, setCompare] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<'share' | 'reprocess' | 'delete' | null>(null);
  const [now] = useState(() => Date.now());

  const pair = item ? beforeAfterPair(item, items) : null;
  const title = item ? mediaTitle(locale, item) : t('title');
  const canDelete = item ? canDeleteMediaItem({ canManage: rights.canManage, canCreate: rights.canCreate, userId: rights.userId, item, now }) : false;

  const changed = () => notifyProjectMediaChanged(projectId);

  function navigate(id: string | null) {
    if (!id) return;
    setEditing(false);
    setCompare(false);
    onNavigate(id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (editing || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
    if (event.key === 'ArrowLeft') navigate(previousId);
    if (event.key === 'ArrowRight') navigate(nextId);
  }

  async function share(next: boolean) {
    if (!item) return;
    setBusy('share');
    const result = await sendBusinessRequest(`/api/projects/${projectId}/media/${item._id}`, 'PATCH', { sharedExternally: next });
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(next ? t('shared') : t('unshared'));
    changed();
  }

  async function reprocess() {
    if (!item) return;
    setBusy('reprocess');
    const result = await sendBusinessRequest(`/api/projects/${projectId}/media/${item._id}/reprocess`, 'POST');
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('reprocessQueued'));
    changed();
  }

  async function remove() {
    if (!item) return;
    setBusy('delete');
    const result = await sendBusinessRequest(`/api/projects/${projectId}/media/${item._id}`, 'DELETE');
    setBusy(null);
    setConfirmDelete(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    changed();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent
        className="sm:max-w-3xl"
        data-testid="media-lightbox"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={() => {
          returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription>{item ? formatMediaInstant(locale, item.capturedAt) : loading ? t('loading') : t('notFound')}</DialogDescription>
        </DialogHeader>

        {!item ? (
          loading && !missing ? (
            <div role="status" aria-label={t('loading')}>
              <Skeleton className="h-64 w-full rounded-lg" />
            </div>
          ) : (
            <EmptyState message={t('notFound')} />
          )
        ) : (
          <div className="min-w-0 space-y-4">
            {compare && pair ? (
              <div className="grid gap-2 sm:grid-cols-2" data-testid="media-compare">
                {[pair.before, pair.after].map((row) => (
                  <figure key={row._id} className="space-y-1">
                    {/* eslint-disable-next-line @next/next/no-img-element -- presigned private URL */}
                    <img src={row.urls.display ?? ''} alt={mediaTitle(locale, row)} decoding="async" className="max-h-[45vh] w-full rounded-lg bg-muted object-contain" />
                    <figcaption className="text-center text-sm font-medium">
                      {translate(locale, `projectMedia.ui.phases.${row.phase}`)} · {formatMediaInstant(locale, row.capturedAt)}
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <Preview item={item} title={title} />
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" disabled={!previousId} onClick={() => navigate(previousId)} aria-label={t('previous')} data-testid="media-lightbox-prev">
                <ChevronLeftIcon className="size-4" aria-hidden />
              </Button>
              <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" disabled={!nextId} onClick={() => navigate(nextId)} aria-label={t('next')} data-testid="media-lightbox-next">
                <ChevronRightIcon className="size-4" aria-hidden />
              </Button>
              {item.urls.original ? (
                <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                  <a href={item.urls.original} download data-testid="media-download-original">
                    <DownloadIcon className="size-4" aria-hidden />
                    {t('downloadOriginal')}
                  </a>
                </Button>
              ) : null}
              {pair ? (
                <Button type="button" variant={compare ? 'default' : 'outline'} className="min-h-11 sm:min-h-9" aria-pressed={compare} onClick={() => setCompare((value) => !value)} data-testid="media-compare-toggle">
                  {t('compare')}
                </Button>
              ) : null}
              {item.processingStatus === 'failed' && rights.canManage ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => void reprocess()} data-testid="media-reprocess">
                  {busy === 'reprocess' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <RotateCcwIcon className="size-4" aria-hidden />}
                  {t('retryProcessing')}
                </Button>
              ) : null}
              {canDelete ? (
                <Button type="button" variant="outline" className="min-h-11 text-destructive sm:min-h-9" disabled={busy !== null} onClick={() => setConfirmDelete(true)} data-testid="media-delete">
                  <Trash2Icon className="size-4" aria-hidden />
                  {t('delete')}
                </Button>
              ) : null}
            </div>
            {compare && pair ? <p className="text-xs text-muted-foreground">{t('compareHint')}</p> : null}

            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">{t('capturedAt')}</dt>
                <dd data-testid="media-lightbox-captured">{formatMediaInstant(locale, item.capturedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('uploadedBy')}</dt>
                <dd data-testid="media-lightbox-uploader">{item.uploadedBy.name || '–'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('phase')}</dt>
                <dd>{translate(locale, `projectMedia.ui.phases.${item.phase}`)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('category')}</dt>
                <dd>{translate(locale, `projectMedia.categories.${item.category}`)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">{t('workItem')}</dt>
                <dd className="break-words">{workItemLabel(item.workItemId) ?? t('none')}</dd>
              </div>
            </dl>

            {editing ? (
              <CommentEditor
                item={item}
                projectId={projectId}
                onCancel={() => setEditing(false)}
                onSaved={() => {
                  setEditing(false);
                  changed();
                }}
              />
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{t('comment')}</h3>
                  {rights.canEdit ? (
                    <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setEditing(true)} data-testid="media-comment-edit">
                      <PencilIcon className="size-4" aria-hidden />
                      {t('editComment')}
                    </Button>
                  ) : null}
                </div>
                <p className="text-sm whitespace-pre-line break-words" data-testid="media-lightbox-comment">
                  {item.comment || t('noComment')}
                </p>
              </div>
            )}

            {rights.canManage ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <Label htmlFor="media-share-switch" className="text-sm">
                  {t('shareExternally')}
                </Label>
                <Switch id="media-share-switch" checked={item.sharedExternally} disabled={busy !== null} onCheckedChange={(next) => void share(next)} data-testid="media-share-switch" />
              </div>
            ) : null}
          </div>
        )}

        <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
              <AlertDialogDescription>{t('deleteDescription')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
              <AlertDialogAction
                disabled={busy === 'delete'}
                onClick={(event) => {
                  event.preventDefault();
                  void remove();
                }}
                data-testid="media-delete-confirm"
              >
                {t('delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
