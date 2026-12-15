/**
 * The CRM menu in collapsible groups (pure, client-safe). What each entry needs (licence, hidden modules, permissions,
 * trade) is decided by components/app-sidebar.tsx; a group without any visible entry is not shown.
 * Group labels: i18n "contacts.title" and "contacts.menu.*".
 */
import { CONTACT_CATEGORIES, type ContactCategory } from '@/lib/contacts/categories';

export type NavEntryKey =
  | 'field'
  | 'dashboard'
  | 'calendar'
  | ContactCategory
  | 'vehicles'
  | 'construction'
  | 'projects'
  | 'tenders'
  | 'tasks'
  | 'planning'
  | 'catalogue'
  | 'quotes'
  | 'invoices'
  | 'materials'
  | 'purchaseOrders'
  | 'expenses'
  | 'documents'
  | 'tickets'
  | 'absences'
  | 'notes'
  | 'exports'
  | 'settings'
  | 'companyProfile';

export const NAV_GROUPS = [
  { key: 'workspace', entries: ['field', 'dashboard', 'calendar'] },
  { key: 'contacts', entries: CONTACT_CATEGORIES },
  { key: 'projects', entries: ['construction', 'vehicles', 'projects', 'tenders', 'tasks', 'planning'] },
  { key: 'sales', entries: ['catalogue', 'quotes', 'invoices'] },
  { key: 'purchasing', entries: ['materials', 'purchaseOrders', 'expenses'] },
  { key: 'internal', entries: ['documents', 'tickets', 'absences', 'notes', 'exports'] },
  { key: 'configuration', entries: ['settings', 'companyProfile'] },
] as const satisfies ReadonlyArray<{ key: string; entries: ReadonlyArray<NavEntryKey> }>;

export type NavGroupKey = (typeof NAV_GROUPS)[number]['key'];

/** Open at the first visit, in addition to the group of the current page. */
export const DEFAULT_OPEN_GROUPS: ReadonlyArray<NavGroupKey> = ['workspace'];

/** What the user opened or closed, kept on the device. */
export const NAV_GROUPS_STORAGE_KEY = 'crm.sidebar.groups.v1';
export type NavGroupState = Partial<Record<NavGroupKey, boolean>>;

const GROUP_KEYS = new Set<string>(NAV_GROUPS.map((group) => group.key));

/** The stored choices, unknown or damaged values left out. */
export function parseNavGroupState(raw: string | null): NavGroupState {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(Object.entries(value).filter(([key, open]) => GROUP_KEYS.has(key) && typeof open === 'boolean'));
  } catch {
    return {};
  }
}

export function isGroupOpen(state: NavGroupState, group: NavGroupKey): boolean {
  return state[group] ?? DEFAULT_OPEN_GROUPS.includes(group);
}

/**
 * The entry of the current page: the longest matching address, so /contacts/architects lights « Architectes » only.
 * Null on a page that has no entry (« Tous les contacts », « Mon compte »…).
 */
export function activeNavUrl(pathname: string, urls: ReadonlyArray<string>): string | null {
  const matching = urls.filter((url) => pathname === url || pathname.startsWith(`${url}/`));
  return matching.sort((a, b) => b.length - a.length)[0] ?? null;
}
