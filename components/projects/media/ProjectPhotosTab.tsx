'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';

import { AlertTriangleIcon, FileIcon, ImagePlusIcon, Loader2Icon, MessageSquareTextIcon, Share2Icon, VideoIcon } from 'lucide-react';

import { formatPlanningDay } from '@/components/planning/planning-shared';
import { useLocale } from '@/components/providers/locale-provider';
import type { MediaRights } from '@/components/projects/media/MediaLightbox';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { replaceQueryParam } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useProjectMedia, useProjectMediaChanged, useProjectMediaItem, type MediaFilters } from '@/hooks/useProjectMedia';
import { useWorkItems } from '@/hooks/useWorkItems';
import { translate } from '@/lib/i18n/messages';
import { ALERT_MEDIA_CATEGORIES, mediaCategoriesFor, PROJECT_MEDIA_PHASES } from '@/lib/media/constants';
import { usesVehicles } from '@/lib/industry/modules';
import { groupByLuxembourgDay, mediaTitle, neighbours, thumbDimensions, tileState, type MediaItem } from '@/lib/media/ui-gallery';
import { hasModuleActionAccess } from '@/lib/route-access';

// The lightbox and the uploader (forms, upload queue) load on first use: the grid itself stays light (M06 §6 F3 perf).
const MediaLightbox = dynamic(() => import('@/components/projects/media/MediaLightbox').then((module) => module.MediaLightbox), { ssr: false });
const MediaUploaderPanel = dynamic(() => import('@/components/projects/media/MediaUploader').then((module) => module.MediaUploaderPanel), { ssr: false });

/** Tiles of the first rows load eagerly (LCP); every other thumbnail is lazy. */
const EAGER_TILES = 4;

function Tile({ item, index, onOpen }: { item: MediaItem; index: number; onOpen: (id: string) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.tile.${key}`, vars);
  const state = tileState(item);
  const title = mediaTitle(locale, item) || t('untitled');
  const size = thumbDimensions(item);
  const alert = (ALERT_MEDIA_CATEGORIES as readonly string[]).includes(item.category);
  return (
    <li className="min-w-0">
      <button
        type="button"
        className="group relative block aspect-square w-full overflow-hidden rounded-md bg-muted text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        onClick={() => onOpen(item._id)}
        data-testid={`media-item-${item._id}`}
        data-state={state}
      >
        {/* The name comes from the content (not aria-label): the visible phase / category badges stay part of it
            (axe label-content-name-mismatch, M06/T6). */}
        <span className="sr-only">{t('open', { name: title })}</span>
        {state === 'image' && item.urls.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), explicit size, lazy
          <img
            src={item.urls.thumb}
            alt=""
            width={size.width}
            height={size.height}
            loading={index < EAGER_TILES ? 'eager' : 'lazy'}
            decoding="async"
            className="size-full object-cover transition group-hover:scale-[1.02]"
          />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-1 p-2 text-center text-xs text-muted-foreground">
            {state === 'processing' ? <Loader2Icon className="size-6 animate-spin text-foreground" aria-hidden /> : null}
            {state === 'failed' ? <AlertTriangleIcon className="size-6 text-amber-700 dark:text-amber-400" aria-hidden /> : null}
            {state === 'video' ? <VideoIcon className="size-6 text-foreground" aria-hidden /> : null}
            {state === 'document' ? <FileIcon className="size-6 text-foreground" aria-hidden /> : null}
            {state === 'comment' ? <MessageSquareTextIcon className="size-6 text-foreground" aria-hidden /> : null}
            <span className="line-clamp-3 break-words text-foreground">
              {state === 'processing' ? t('processing') : state === 'failed' ? t('failed') : state === 'comment' ? (item.comment ?? '') : title}
            </span>
          </span>
        )}
        <span className="absolute bottom-1 left-1 flex max-w-[calc(100%-0.5rem)] flex-wrap gap-1">
          <span className="rounded bg-black/70 px-1.5 py-0.5 text-[11px] leading-tight font-medium text-white">{translate(locale, `projectMedia.ui.phases.${item.phase}`)}</span>
          {alert ? (
            <span className="inline-flex items-center gap-0.5 rounded bg-red-700 px-1.5 py-0.5 text-[11px] leading-tight font-medium text-white">
              <AlertTriangleIcon className="size-3" aria-hidden />
              {translate(locale, `projectMedia.categories.${item.category}`)}
            </span>
          ) : null}
        </span>
        {item.sharedExternally ? (
          <span className="absolute top-1 right-1 rounded bg-black/70 p-1 text-white" title={t('shared')}>
            <Share2Icon className="size-3" aria-hidden />
            <span className="sr-only">{t('shared')}</span>
          </span>
        ) : null}
      </button>
    </li>
  );
}

/**
 * M06/F3: project "Photos" tab. Thumbnails grouped by Luxembourg day (newest first, 60 per page, "Load more"),
 * filters phase / category / work item, the uploader (projectMedia:create) and the lightbox (`?media=<id>`, also the
 * History tab's deep link). Pending items show a placeholder and the list polls until they are processed.
 */
export function ProjectPhotosTab({ projectId, locked = false }: { projectId: string; locked?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.${key}`, vars);
  const searchParams = useSearchParams();
  const openId = searchParams?.get('media') ?? null;
  const { user } = useAuthMe();
  const access = (action: 'create' | 'edit' | 'manage') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projectMedia', action });
  // Client report 17 Dec 2026 (I4): no new photo on a cancelled project.
  const rights: MediaRights = { userId: user?.id ?? null, canCreate: access('create') && !locked, canEdit: access('edit') && !locked, canManage: access('manage') && !locked };

  const [filters, setFilters] = useState<MediaFilters>({});
  const [uploaderOpen, setUploaderOpen] = useState(false);
  const { items, total, hasMore, loadingMore, loadMore, isLoading, error, mutate } = useProjectMedia(projectId, filters);
  const { items: workItems } = useWorkItems(projectId);
  const workItemOptions = useMemo(() => (workItems ?? []).filter((item) => item.kind === 'item'), [workItems]);
  const workItemLabel = (id: string | null) => {
    if (!id) return null;
    const row = (workItems ?? []).find((item) => item._id === id);
    return row ? [row.number, row.description].filter(Boolean).join(' · ') : null;
  };

  const loaded = items ?? [];
  const fromList = openId ? (loaded.find((item) => item._id === openId) ?? null) : null;
  const single = useProjectMediaItem(projectId, openId && !fromList && items ? openId : null);
  useProjectMediaChanged(projectId, () => void single.mutate());
  const openItem = fromList ?? single.item;
  const around = neighbours(
    loaded.map((item) => item._id),
    openId ?? ''
  );
  const groups = groupByLuxembourgDay(loaded, (item) => item.capturedAt ?? item.createdAt);
  const groupOffsets = groups.map((_, index) => groups.slice(0, index).reduce((sum, group) => sum + group.items.length, 0));
  const filtered = Boolean(filters.phase || filters.category || filters.workItemId);

  const setFilter = (key: keyof MediaFilters, value: string) => setFilters((current) => ({ ...current, [key]: value || undefined }));

  return (
    <div className="space-y-4" data-testid="project-photos-tab">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:flex md:flex-wrap md:items-end">
          <div className="space-y-1">
            <Label htmlFor="media-filter-phase">{t('filters.phase')}</Label>
            <select id="media-filter-phase" className="h-11 w-full rounded-md border bg-background px-2 text-sm md:h-9 md:w-40" value={filters.phase ?? ''} onChange={(event) => setFilter('phase', event.target.value)} data-testid="media-filter-phase">
              <option value="">{t('filters.allPhases')}</option>
              {PROJECT_MEDIA_PHASES.map((value) => (
                <option key={value} value={value}>
                  {t(`phases.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="media-filter-category">{t('filters.category')}</Label>
            <select id="media-filter-category" className="h-11 w-full rounded-md border bg-background px-2 text-sm md:h-9 md:w-44" value={filters.category ?? ''} onChange={(event) => setFilter('category', event.target.value)} data-testid="media-filter-category">
              <option value="">{t('filters.allCategories')}</option>
              {mediaCategoriesFor({ garage: usesVehicles(user) }).map((value) => (
                <option key={value} value={value}>
                  {translate(locale, `projectMedia.categories.${value}`)}
                </option>
              ))}
            </select>
          </div>
          {workItemOptions.length > 0 ? (
            <div className="col-span-2 space-y-1 sm:col-span-1">
              <Label htmlFor="media-filter-workitem">{t('filters.workItem')}</Label>
              <select id="media-filter-workitem" className="h-11 w-full rounded-md border bg-background px-2 text-sm md:h-9 md:w-56" value={filters.workItemId ?? ''} onChange={(event) => setFilter('workItemId', event.target.value)} data-testid="media-filter-workitem">
                <option value="">{t('filters.allWorkItems')}</option>
                {workItemOptions.map((item) => (
                  <option key={item._id} value={item._id}>
                    {[item.number, item.description].filter(Boolean).join(' · ').slice(0, 80)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {filtered ? (
            <Button type="button" variant="ghost" className="col-span-2 min-h-11 justify-self-start sm:col-span-1 md:min-h-9" onClick={() => setFilters({})} data-testid="media-filter-clear">
              {t('filters.clear')}
            </Button>
          ) : null}
        </div>
        {rights.canCreate ? (
          <Button type="button" className="min-h-12 w-full md:min-h-9 md:w-auto" onClick={() => setUploaderOpen(true)} data-testid="media-add-open">
            <ImagePlusIcon className="size-4" aria-hidden />
            {t('add')}
          </Button>
        ) : null}
      </div>

      {error && !items ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()} data-testid="media-retry">
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && !items ? (
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6" role="status" aria-label={t('loading')}>
          {Array.from({ length: 12 }, (_, index) => (
            <Skeleton key={index} className="aspect-square w-full rounded-md" />
          ))}
        </div>
      ) : loaded.length === 0 ? (
        <EmptyState message={filtered ? t('emptyFiltered') : t('empty')} />
      ) : (
        <div className="space-y-5" data-testid="media-grid" data-total={total}>
          {groups.map((group, groupIndex) => (
            <section key={group.day ?? 'unknown'} aria-labelledby={`media-day-${group.day ?? 'unknown'}`} className="space-y-2">
              <h3 id={`media-day-${group.day ?? 'unknown'}`} className="flex items-baseline justify-between gap-2 text-sm font-semibold">
                <span className="inline-block first-letter:uppercase">{group.day ? formatPlanningDay(locale, group.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : t('unknownDay')}</span>
                <span className="text-xs font-normal text-muted-foreground">{t('dayCount', { count: group.items.length })}</span>
              </h3>
              <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
                {group.items.map((item, index) => (
                  <Tile key={item._id} item={item} index={groupOffsets[groupIndex] + index} onOpen={(id) => replaceQueryParam('media', id)} />
                ))}
              </ul>
            </section>
          ))}
          {hasMore ? (
            <div className="flex justify-center">
              <Button type="button" variant="outline" className="min-h-11" disabled={loadingMore} onClick={() => void loadMore()} data-testid="media-load-more">
                {loadingMore ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {loadingMore ? t('loadingMore') : t('loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {openId ? (
        <MediaLightbox
          projectId={projectId}
          item={openItem}
          loading={!items || single.isLoading}
          missing={Boolean(single.error)}
          items={loaded}
          workItemLabel={workItemLabel}
          rights={rights}
          previousId={around.previous}
          nextId={around.next}
          onNavigate={(id) => replaceQueryParam('media', id)}
          onClose={() => replaceQueryParam('media', null)}
        />
      ) : null}

      {uploaderOpen ? <MediaUploaderPanel open={uploaderOpen} onOpenChange={setUploaderOpen} projectId={projectId} /> : null}
    </div>
  );
}
