import { describe, expect, it } from 'vitest';

import { CONTACT_CATEGORIES, CONTACT_CATEGORY_URLS, contactCategoryCondition, contactCategoryFromSlug, visibleContactCategories } from '@/lib/contacts/categories';

describe('contact categories', () => {
  it('follows the order asked for the menu', () => {
    expect([...CONTACT_CATEGORIES]).toEqual(['prospects', 'clients', 'owners', 'project_managers', 'architects', 'suppliers', 'subcontractors', 'partners']);
  });

  it('a building trade sees every category; another trade does not see the building ones', () => {
    expect(visibleContactCategories({ buildingTrade: true, canViewClients: true, canViewSuppliers: true })).toEqual([...CONTACT_CATEGORIES]);
    expect(visibleContactCategories({ buildingTrade: false, canViewClients: true, canViewSuppliers: true })).toEqual(['prospects', 'clients', 'suppliers', 'subcontractors', 'partners']);
  });

  it('follows the permissions on clients and suppliers', () => {
    expect(visibleContactCategories({ buildingTrade: true, canViewClients: false, canViewSuppliers: true })).toEqual(['suppliers']);
    expect(visibleContactCategories({ buildingTrade: true, canViewClients: true, canViewSuppliers: false })).not.toContain('suppliers');
    expect(visibleContactCategories({ buildingTrade: true, canViewClients: false, canViewSuppliers: false })).toEqual([]);
  });

  it('finds a category from its address, never clients or suppliers (they have their own page)', () => {
    expect(contactCategoryFromSlug('project-managers')).toBe('project_managers');
    expect(contactCategoryFromSlug('clients')).toBeNull();
    expect(contactCategoryFromSlug('nope')).toBeNull();
    expect(CONTACT_CATEGORY_URLS.clients).toBe('/clients');
  });

  it('contacts created before the roles existed stay clients, and are in no other category', () => {
    expect(contactCategoryCondition('clients')).toEqual({ $or: [{ roles: { $in: ['client', 'bill_to'] } }, { roles: { $exists: false } }, { roles: { $size: 0 } }] });
    expect(contactCategoryCondition('owners')).toEqual({ roles: { $in: ['owner'] } });
  });
});
