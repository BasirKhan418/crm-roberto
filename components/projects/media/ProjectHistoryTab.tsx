'use client';

import { useEffect, useRef } from 'react';

import { Loader2Icon } from 'lucide-react';

import { formatPlanningDay } from '@/components/planning/planning-shared';
import { useLocale } from '@/components/providers/locale-provider';
import { TimelineItem } from '@/components/projects/media/TimelineItem';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useProjectTimeline } from '@/hooks/useProjectTimeline';
import { translate } from '@/lib/i18n/messages';
import { groupByLuxembourgDay } from '@/lib/media/ui-gallery';
import { projectTabSearch, timelineEntryKey, timelineTarget } from '@/lib/media/ui-timeline';
import { hasModuleActionAccess } from '@/lib/route-access';

/** Switches the project page to another tab with deep-link params in one history entry replacement (see replaceQueryParam). */
function openProjectTab(tab: string, params: Record<string, string>) {
  const url = new URL(window.location.href);
  window.history.replaceState(null, '', `${url.pathname}${projectTabSearch(url.search, tab, params)}${url.hash}`);
  window.scrollTo({ top: 0 });
}

/**
 * M06/F3: project "History" tab: GET /api/projects/[id]/timeline as a vertical timeline (media, messages of visible
 * threads, stock receipts / consumption, project audit entries), newest first, sticky Luxembourg day headers,
 * infinite scroll by cursor (IntersectionObserver) with a "Load more" button for keyboard users.
 */
export function ProjectHistoryTab({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.history.${key}`, vars);
  const { user } = useAuthMe();
  const rights = {
    canViewMessages: hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projectChat', action: 'view' }),
    canViewPurchaseOrders: hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'purchaseOrders', action: 'view' }),
  };
  const { items, hasMore, loadingMore, loadMore, isLoading, error, mutate } = useProjectTimeline(projectId);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || loadingMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMore]);

  if (error && !items) {
    return (
      <div className="space-y-2">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()} data-testid="timeline-retry">
          {translate(locale, 'projectMedia.ui.retry')}
        </Button>
      </div>
    );
  }
  if (isLoading && !items) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')}>
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="flex gap-3">
            <Skeleton className="size-9 rounded-full" />
            <Skeleton className="h-14 flex-1 rounded-lg" />
          </div>
        ))}
      </div>
    );
  }
  if (!items || items.length === 0) return <EmptyState message={t('empty')} />;

  const groups = groupByLuxembourgDay(items, (item) => item.at);
  return (
    <section className="space-y-4" aria-label={t('regionLabel')} data-testid="project-history-tab">
      {groups.map((group) => (
        <div key={group.day ?? 'unknown'} className="space-y-1">
          <h3 className="sticky top-12 z-[5] -mx-1 bg-background px-1 py-1.5 text-sm font-semibold first-letter:uppercase" data-testid={`timeline-day-${group.day ?? 'unknown'}`}>
            {group.day ? formatPlanningDay(locale, group.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : translate(locale, 'projectMedia.ui.unknownDay')}
          </h3>
          <ol className="relative space-y-1 before:absolute before:top-2 before:bottom-2 before:left-[1.625rem] before:w-px before:bg-border">
            {group.items.map((item) => (
              <TimelineItem key={timelineEntryKey(item)} item={item} target={timelineTarget(item, rights)} onOpenTab={(tab, params) => openProjectTab(tab, params)} />
            ))}
          </ol>
        </div>
      ))}
      <div ref={sentinelRef} aria-hidden className="h-px" />
      {hasMore ? (
        <div className="flex justify-center">
          <Button type="button" variant="outline" className="min-h-11" disabled={loadingMore} onClick={() => void loadMore()} data-testid="timeline-load-more">
            {loadingMore ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {loadingMore ? translate(locale, 'projectMedia.ui.loadingMore') : t('loadMore')}
          </Button>
        </div>
      ) : (
        <p className="text-center text-xs text-muted-foreground" data-testid="timeline-end">
          {t('end')}
        </p>
      )}
    </section>
  );
}
