/**
 * M06/F3: pure, client-safe helpers of the project History tab (lib/projects/timeline.ts items): deep links, icon
 * keys, detail lines. Unit-tested in tests/unit/media/ui-timeline.test.ts.
 */

import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';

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
  if (item.type === 'payment' && isId(item.refs.invoiceId)) return { kind: 'href', href: `/invoices/${item.refs.invoiceId}` };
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
  if (item.type === 'stock') return item.refs.movementType === 'consumption' || item.refs.movementType === 'site_consumption' ? 'consumption' : 'receipt';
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

/**
 * Client report 16 Dec 2026: how the History tab shows an audited project field.
 *  - step / status / date / text / list: "Label : from → to" with the values in words;
 *  - label: the label only (ids, addresses, budgets and other structured values mean nothing as raw text).
 */
type AuditFieldKind = 'step' | 'status' | 'date' | 'text' | 'list' | 'label';
const AUDIT_FIELD_KINDS: Record<string, AuditFieldKind> = {
  workflowStep: 'step',
  status: 'status',
  startDate: 'date',
  endDate: 'date',
  name: 'text',
  description: 'text',
  color: 'text',
  tags: 'list',
  clientId: 'label',
  siteAddress: 'label',
  supervisorId: 'label',
  teamUserIds: 'label',
  budget: 'label',
  billToClientId: 'label',
  architectClientId: 'label',
  customFields: 'label',
  repairOrder: 'label',
  processingStatus: 'label',
  quote: 'label',
  invoice: 'label',
  expense: 'label',
  client_attachment: 'label',
};

/** Records filed on the project: the summary already names them (« Rapport client créé »), so no field line. */
const AUDIT_RECORD_FIELDS = new Set(['clientReport', 'loadingSlip', 'retentionReleaseRequest', 'planningRelease', 'thread', 'externalParticipant', 'message']);


export type AuditLineOptions = {
  locale: 'en' | 'fr';
  /** The company's name of a project workflow step ("signed" → "Signé"); null when unknown. */
  stepLabel?: (key: string) => string | null;
};

function auditValueText(kind: AuditFieldKind, value: unknown, options: AuditLineOptions): string {
  if (value === null || value === undefined || value === '') return '–';
  const text = String(value);
  if (kind === 'step') return options.stepLabel?.(text) ?? text;
  if (kind === 'status') {
    const key = `projects.statuses.${text}`;
    const label = translate(options.locale, key);
    return label === key ? text : label;
  }
  if (kind === 'date') return formatDay(options.locale, text) || text;
  if (kind === 'list') {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.length ? parsed.map(String).join(', ') : '–';
    } catch {
      // not JSON: shown as it is
    }
  }
  return text;
}

/**
 * "field: from → to" of an audit item when the API returned primitive values (money values are stripped server-side).
 * Without `options` the storage key and raw values are returned (kept for callers that have no locale); with them the
 * field and its values are named in the user's language.
 */
export function auditChangeLine(item: TimelineEntry, options?: AuditLineOptions): string | null {
  if (item.type !== 'audit') return null;
  const field = str(item.refs.field);
  if (!field) return null;
  const hasFrom = 'from' in item.refs;
  const hasTo = 'to' in item.refs;
  if (!options) {
    const show = (value: unknown) => (value === null || value === undefined || value === '' ? '–' : String(value));
    if (!hasFrom && !hasTo) return field;
    return `${field}: ${show(item.refs.from)} → ${show(item.refs.to)}`;
  }
  const root = field.split(/[:.]/)[0];
  if (root === 'dailyReport') {
    // Client report 16 Dec 2026 (site journal): the day of the report, a link-free line.
    const event = field.endsWith('.validated') ? 'validated' : 'created';
    return translate(options.locale, `projectMedia.ui.history.dailyReport_${event}`, { date: auditValueText('date', item.refs.to, options) });
  }
  const kind = AUDIT_RECORD_FIELDS.has(root) ? undefined : AUDIT_FIELD_KINDS[root];
  // A field this screen does not know yet: nothing (client list 23 Dec 2026 §7: a storage key is never shown).
  if (!kind) return null;
  const label = translate(options.locale, `projectMedia.ui.history.fields.${root}`);
  if (kind === 'label' || (!hasFrom && !hasTo)) return label;
  return translate(options.locale, 'projectMedia.ui.history.change', {
    field: label,
    from: auditValueText(kind, item.refs.from, options),
    to: auditValueText(kind, item.refs.to, options),
  });
}

/** One record may have several entries (created, completed…): type + event + id is unique. */
export function timelineEntryKey(item: TimelineEntry): string {
  return [item.type, str(item.refs.event), item.id].filter(Boolean).join('-');
}

/** Flattens SWR-infinite pages into one list without duplicates (by type + event + id), keeping order. */
export function flattenTimelinePages(pages: ReadonlyArray<TimelinePage | undefined> | undefined): TimelineEntry[] {
  const seen = new Set<string>();
  const out: TimelineEntry[] = [];
  for (const page of pages ?? []) {
    for (const item of page?.items ?? []) {
      const key = timelineEntryKey(item);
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
