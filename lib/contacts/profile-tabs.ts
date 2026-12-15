/**
 * Which activities of a 360° profile get a tab (pure, client-safe). The server already left out what the user may not
 * open (lib/contacts/overview-access.ts). What does not go with the contact's roles or the company's trade is shown
 * only when there is something in it, so nothing linked to a contact is ever out of reach.
 */
import { clientRolesOf, isSupplierSideOnly, supplierSideRolesOf } from '@/lib/clients/roles';
import { OVERVIEW_SECTIONS, type ContactOverview, type OverviewSection } from '@/lib/contacts/overview';

/** The menu page of each activity: hidden modules stay out of the profile like out of the menu. */
export const SECTION_URLS: Record<OverviewSection, string> = {
  tenders: '/tenders',
  projects: '/projects',
  tasks: '/tasks',
  planning: '/calendar',
  quotes: '/quotes',
  invoices: '/invoices',
  purchaseOrders: '/purchase-orders',
  expenses: '/expenses',
  tickets: '/tickets',
  documents: '/documents',
};

export function profileSections(params: {
  overview: ContactOverview | undefined;
  /** Roles of the contact; a supplier without any other role: ['supplier']. */
  roles: unknown;
  /** Building-site trade: tenders belong to the workspace. */
  siteWork: boolean;
  isHidden: (url: string) => boolean;
}): OverviewSection[] {
  const { overview } = params;
  if (!overview) return [];
  const roles = clientRolesOf(params.roles);
  const boughtFrom = supplierSideRolesOf(roles).length > 0;
  const onlyBoughtFrom = isSupplierSideOnly(roles);
  const expected: Record<OverviewSection, boolean> = {
    tenders: params.siteWork && !onlyBoughtFrom,
    projects: true,
    tasks: true,
    planning: true,
    quotes: !onlyBoughtFrom,
    invoices: !onlyBoughtFrom,
    purchaseOrders: boughtFrom,
    expenses: boughtFrom,
    tickets: true,
    documents: true,
  };
  return OVERVIEW_SECTIONS.filter((section) => {
    const list = overview[section];
    if (!list || params.isHidden(SECTION_URLS[section])) return false;
    return expected[section] || list.total > 0;
  });
}
