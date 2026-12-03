/**
 * M06/F3: pure, client-safe helpers of the project History tab (lib/projects/timeline.ts items): deep links, icon
 * keys, detail lines. Unit-tested in tests/unit/media/ui-timeline.test.ts.
 */

/** Client shape of GET /api/projects/[id]/timeline items. */
export type TimelineEntry = {
  type: 'media' | 'message' | 'stock' | 'audit' | string;
  id: string;
  at: string;
  actor: { id: string | null; name: string | null };
  summary: string;
  refs: Record<string, unknown>;
};

export type TimelinePage = { success: boolean; items: TimelineEntry[]; nextCursor: string | null };

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);
const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

/**
 * Where tapping an item leads:
 *  - media → the Photos tab with that item's lightbox (`?tab=photos&media=<id>`);
 *  - message → the Messages tab on its thread (`?tab=messages&thread=<threadId>`);
 *  - stock with a purchase order (and the right to see purchase orders) → /purchase-orders/<id>;
 *  - anything else → none.
 */
export type TimelineTarget = { kind: 'tab'; tab: 'photos' | 'messages'; params: Record<string, string> } | { kind: 'href'; href: string } | null;

export function timelineTarget(item: TimelineEntry, rights: { canViewMessages: boolean; canViewPurchaseOrders: boolean }): TimelineTarget {
  if (item.type === 'media') {
    const mediaId = item.refs.mediaId ?? item.id;
    return isId(mediaId) ? { kind: 'tab', tab: 'photos', params: { media: mediaId } } : null;
  }
  if (item.type === 'message') {
    const threadId = item.refs.threadId;
    return rights.canViewMessages && isId(threadId) ? { kind: 'tab', tab: 'messages', params: { thread: threadId } } : null;
  }
  if (item.type === 'stock') {
    const purchaseOrderId = item.refs.purchaseOrderId;
    return rights.canViewPurchaseOrders && isId(purchaseOrderId) ? { kind: 'href', href: `/purchase-orders/${purchaseOrderId}` } : null;
  }
  return null;
}

export type TimelineIcon = 'photo' | 'video' | 'document' | 'comment' | 'alert' | 'message' | 'receipt' | 'consumption' | 'audit';

/** Icon key per item type (and media kind / alert category, stock movement type). */
export function timelineIcon(item: TimelineEntry): TimelineIcon {
  if (item.type === 'media') {
    const category = str(item.refs.category);
    if (category === 'defect' || category === 'incident' || category === 'unexpected') return 'alert';
    const kind = str(item.refs.kind);
    if (kind === 'video') return 'video';
    if (kind === 'document') return 'document';
    if (kind === 'comment') return 'comment';
    return 'photo';
  }
  if (item.type === 'message') return 'message';
  if (item.type === 'stock') return item.refs.movementType === 'consumption' ? 'consumption' : 'receipt';
  return 'audit';
}

/** "12.5 m² Cement" style quantity line of a stock item (quantity with up to 3 decimals in the user's locale). */
export function stockQuantityLine(item: TimelineEntry, locale: 'en' | 'fr'): string | null {
  if (item.type !== 'stock') return null;
  const quantity = typeof item.refs.quantity === 'number' && Number.isFinite(item.refs.quantity) ? Math.abs(item.refs.quantity) : null;
  const name = str(item.refs.materialName);
  const unit = str(item.refs.unit);
  if (quantity === null && !name) return null;
  const amount = quantity === null ? null : new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 }).format(quantity);
  return [amount, unit, name].filter(Boolean).join(' ');
}

/** "field: from → to" of an audit item when the API returned primitive values (money values are stripped server-side). */
export function auditChangeLine(item: TimelineEntry): string | null {
  if (item.type !== 'audit') return null;
  const field = str(item.refs.field);
  if (!field) return null;
  const show = (value: unknown) => (value === null || value === undefined || value === '' ? '–' : String(value));
  const hasFrom = 'from' in item.refs;
  const hasTo = 'to' in item.refs;
  if (!hasFrom && !hasTo) return field;
  return `${field}: ${show(item.refs.from)} → ${show(item.refs.to)}`;
}

/** Flattens SWR-infinite pages into one list without duplicates (by type + id), keeping order. */
export function flattenTimelinePages(pages: ReadonlyArray<TimelinePage | undefined> | undefined): TimelineEntry[] {
  const seen = new Set<string>();
  const out: TimelineEntry[] = [];
  for (const page of pages ?? []) {
    for (const item of page?.items ?? []) {
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

/** SWR-infinite key builder of the timeline (cursor pagination): null once a page says there is no next cursor. */
export function timelineKey(projectId: string | null, limit: number) {
  return (index: number, previous: TimelinePage | null): string | null => {
    if (!projectId) return null;
    if (index === 0) return `/api/projects/${projectId}/timeline?limit=${limit}`;
    if (!previous?.nextCursor) return null;
    return `/api/projects/${projectId}/timeline?limit=${limit}&cursor=${encodeURIComponent(previous.nextCursor)}`;
  };
}

/** Query string of the project page after a deep link to another tab (keeps unrelated params, drops other deep links). */
export function projectTabSearch(current: string, tab: string, params: Record<string, string>): string {
  const search = new URLSearchParams(current.startsWith('?') ? current.slice(1) : current);
  for (const key of ['media', 'thread', 'task']) search.delete(key);
  search.set('tab', tab);
  for (const [key, value] of Object.entries(params)) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : '';
}
