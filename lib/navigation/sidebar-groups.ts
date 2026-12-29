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
  | 'maintenance'
  | 'tyres'
  | 'inspections'
  | 'workshopBoard'
  | 'receptions'
  | 'repairTracking'
  | 'qualityControl'
  | 'customerReminders'
  | 'claims'
  | 'expertises'
  | 'coverageRequests'
  | 'claimDecisions'
  | 'construction'
  | 'projects'
  | 'tenders'
  | 'tasks'
  | 'planning'
  | 'catalogue'
  | 'quotes'
  | 'invoices'
  | 'creditNotes'
  | 'materials'
  | 'purchaseOrders'
  | 'priceRequests'
  | 'expenses'
  | 'documents'
  | 'tickets'
  | 'absences'
  | 'fleet'
  | 'hr'
  | 'hrTime'
  | 'myHr'
  | 'notes'
  | 'exports'
  | 'settings'
  | 'companyProfile';

export const NAV_GROUPS = [
  { key: 'workspace', entries: ['field', 'dashboard', 'calendar', 'myHr'] },
  { key: 'contacts', entries: CONTACT_CATEGORIES },
  { key: 'projects', entries: ['construction', 'vehicles', 'projects', 'tenders', 'tasks', 'planning'] },
  { key: 'sales', entries: ['catalogue', 'quotes', 'invoices', 'creditNotes'] },
  { key: 'purchasing', entries: ['materials', 'priceRequests', 'purchaseOrders', 'expenses'] },
  { key: 'internal', entries: ['documents', 'tickets', 'hr', 'hrTime', 'absences', 'fleet', 'notes', 'exports'] },
  { key: 'configuration', entries: ['settings', 'companyProfile'] },
] as const satisfies ReadonlyArray<{ key: string; entries: ReadonlyArray<NavEntryKey> }>;

/**
 * Garages (industry capability "vehicles"): the menu of the automotive requirements §1. Repair orders are the projects
 * (company terminology), the workshop planning is the planning, spare parts are the materials. Reception, repair
 * tracking and quality control are lists of repair orders; expertises, coverage requests and decisions are the claims
 * of a group of statuses. The workshop board and tasks are kept next to the planning.
 */
export const GARAGE_NAV_GROUPS = [
  { key: 'workspace', entries: ['field', 'dashboard', 'calendar', 'myHr'] },
  { key: 'contacts', entries: CONTACT_CATEGORIES },
  { key: 'workshop', entries: ['vehicles', 'receptions', 'projects', 'planning', 'repairTracking', 'qualityControl', 'workshopBoard', 'tasks'] },
  { key: 'claims', entries: ['claims', 'expertises', 'coverageRequests', 'claimDecisions'] },
  { key: 'sales', entries: ['catalogue', 'quotes', 'invoices', 'creditNotes'] },
  { key: 'purchasing', entries: ['materials', 'tyres', 'priceRequests', 'purchaseOrders', 'expenses'] },
  { key: 'maintenance', entries: ['maintenance', 'inspections', 'customerReminders'] },
  { key: 'internal', entries: ['documents', 'tickets', 'hr', 'hrTime', 'absences', 'fleet', 'notes', 'exports'] },
  { key: 'configuration', entries: ['settings', 'companyProfile'] },
] as const satisfies ReadonlyArray<{ key: string; entries: ReadonlyArray<NavEntryKey> }>;

export type NavGroupKey = (typeof NAV_GROUPS)[number]['key'] | (typeof GARAGE_NAV_GROUPS)[number]['key'];
export type NavGroup = { key: NavGroupKey; entries: ReadonlyArray<NavEntryKey> };

/** The menu of a company: the garage one for trades with vehicles, the general one otherwise. */
export function navGroupsFor(params: { garage: boolean }): ReadonlyArray<NavGroup> {
  return params.garage ? GARAGE_NAV_GROUPS : NAV_GROUPS;
}

/** Open at the first visit, in addition to the group of the current page. */
export const DEFAULT_OPEN_GROUPS: ReadonlyArray<NavGroupKey> = ['workspace'];

/** What the user opened or closed, kept on the device. */
export const NAV_GROUPS_STORAGE_KEY = 'crm.sidebar.groups.v1';
export type NavGroupState = Partial<Record<NavGroupKey, boolean>>;

const GROUP_KEYS = new Set<string>([...NAV_GROUPS, ...GARAGE_NAV_GROUPS].map((group) => group.key));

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
