/**
 * « Contacts & Entreprises »: the categories of the menu (pure, client-safe). Every category is a view on the same
 * contacts, filtered by role; « Fournisseurs » is the suppliers module. Labels: i18n "contacts.categories.<key>".
 */
import type { ClientRole } from '@/lib/clients/roles';

export const CONTACT_CATEGORIES = [
  'prospects',
  'clients',
  'owners',
  'project_managers',
  'architects',
  'insurers',
  'experts',
  'leasing_companies',
  'suppliers',
  'subcontractors',
  'partners',
] as const;
export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export const CONTACT_CATEGORY_URLS: Record<ContactCategory, string> = {
  prospects: '/contacts/prospects',
  clients: '/clients',
  owners: '/contacts/owners',
  project_managers: '/contacts/project-managers',
  architects: '/contacts/architects',
  insurers: '/contacts/insurers',
  experts: '/contacts/experts',
  leasing_companies: '/contacts/leasing-companies',
  suppliers: '/suppliers',
  subcontractors: '/contacts/subcontractors',
  partners: '/contacts/partners',
};

/** Every contact, whatever its role (reached from the chips above the lists). */
export const ALL_CONTACTS_URL = '/contacts';

const CATEGORY_ROLES: Record<Exclude<ContactCategory, 'suppliers'>, ReadonlyArray<ClientRole>> = {
  prospects: ['prospect'],
  clients: ['client', 'bill_to'],
  owners: ['owner'],
  project_managers: ['project_manager', 'engineering_office'],
  architects: ['architect'],
  insurers: ['insurer'],
  experts: ['automotive_expert'],
  leasing_companies: ['leasing_company'],
  subcontractors: ['subcontractor'],
  partners: ['partner', 'general_contractor', 'fleet_manager'],
};

/** The role given to a contact created from a category. */
export const CATEGORY_DEFAULT_ROLE: Record<ContactCategory, ClientRole> = {
  prospects: 'prospect',
  clients: 'client',
  owners: 'owner',
  project_managers: 'project_manager',
  architects: 'architect',
  insurers: 'insurer',
  experts: 'automotive_expert',
  leasing_companies: 'leasing_company',
  suppliers: 'supplier',
  subcontractors: 'subcontractor',
  partners: 'partner',
};

/** Categories that only make sense for building trades. */
const SITE_CATEGORIES: ReadonlySet<ContactCategory> = new Set(['owners', 'project_managers', 'architects']);

/** Categories that only make sense for garages (insurance claims, leasing). */
const GARAGE_CATEGORIES: ReadonlySet<ContactCategory> = new Set(['insurers', 'experts', 'leasing_companies']);

export function isContactCategory(value: unknown): value is ContactCategory {
  return typeof value === 'string' && (CONTACT_CATEGORIES as readonly string[]).includes(value);
}

/** `/contacts/<slug>` → its category (null: unknown page). */
export function contactCategoryFromSlug(slug: string): ContactCategory | null {
  return CONTACT_CATEGORIES.find((category) => CONTACT_CATEGORY_URLS[category] === `/contacts/${slug}`) ?? null;
}

/**
 * MongoDB condition of a category on the clients collection. A contact without any role is an ordinary client
 * (every contact created before the roles existed).
 */
export function contactCategoryCondition(category: ContactCategory): Record<string, unknown> {
  if (category === 'suppliers') return { roles: 'supplier' };
  const roles = [...CATEGORY_ROLES[category]];
  if (category !== 'clients') return { roles: { $in: roles } };
  return { $or: [{ roles: { $in: roles } }, { roles: { $exists: false } }, { roles: { $size: 0 } }] };
}

/** The categories of the menu for a company: its trade, the modules it shows and what the user may open. */
export function visibleContactCategories(params: { buildingTrade: boolean; garageTrade?: boolean; canViewClients: boolean; canViewSuppliers: boolean }): ContactCategory[] {
  return CONTACT_CATEGORIES.filter((category) => {
    if (category === 'suppliers') return params.canViewSuppliers;
    if (GARAGE_CATEGORIES.has(category) && !params.garageTrade) return false;
    return params.canViewClients && (params.buildingTrade || !SITE_CATEGORIES.has(category));
  });
}
