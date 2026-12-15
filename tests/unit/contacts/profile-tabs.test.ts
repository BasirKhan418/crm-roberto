import { describe, expect, it } from 'vitest';

import { OVERVIEW_SECTIONS, type ContactOverview, type OverviewSection } from '@/lib/contacts/overview';
import { profileSections } from '@/lib/contacts/profile-tabs';

const row = { _id: '1', href: '/x', title: 'X', detail: null, status: null, current: true, date: null };
const overview = (filled: OverviewSection[] = [], sections: readonly OverviewSection[] = OVERVIEW_SECTIONS): ContactOverview =>
  Object.fromEntries(sections.map((section) => [section, filled.includes(section) ? { total: 1, items: [row] } : { total: 0, items: [] }]));
const tabs = (params: Partial<Parameters<typeof profileSections>[0]>) => profileSections({ overview: overview(), roles: ['client'], siteWork: true, isHidden: () => false, ...params });

describe('tabs of a contact profile', () => {
  it('a client of a building company: tenders, projects, quotes, invoices; purchases only when there are some', () => {
    expect(tabs({})).toEqual(['tenders', 'projects', 'tasks', 'planning', 'quotes', 'invoices', 'tickets', 'documents']);
    expect(tabs({ overview: overview(['purchaseOrders']) })).toContain('purchaseOrders');
  });

  it('a trade without building sites has no tenders tab', () => {
    expect(tabs({ siteWork: false })).not.toContain('tenders');
  });

  it('a supplier: purchases instead of quotes and invoices, unless it has some', () => {
    expect(tabs({ roles: ['supplier'] })).toEqual(['projects', 'tasks', 'planning', 'purchaseOrders', 'expenses', 'tickets', 'documents']);
    expect(tabs({ roles: ['subcontractor'], overview: overview(['quotes']) })).toContain('quotes');
  });

  it('a company that is both client and supplier has both sides', () => {
    expect(tabs({ roles: ['client', 'supplier'] })).toEqual([...OVERVIEW_SECTIONS]);
  });

  it('what the server left out (permission, licence) and hidden modules have no tab, even with content', () => {
    expect(tabs({ overview: overview(['invoices'], ['projects', 'invoices']) })).toEqual(['projects', 'invoices']);
    expect(tabs({ overview: overview(['tickets']), isHidden: (url) => url === '/tickets' })).not.toContain('tickets');
    expect(tabs({ overview: undefined })).toEqual([]);
  });
});
