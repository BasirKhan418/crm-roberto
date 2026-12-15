import { describe, expect, it } from 'vitest';

import { NAV_GROUPS, activeNavUrl, isGroupOpen, parseNavGroupState } from '@/lib/navigation/sidebar-groups';

describe('menu groups', () => {
  it('has the groups and the order asked for, every entry in one group only', () => {
    expect(NAV_GROUPS.map((group) => group.key)).toEqual(['workspace', 'contacts', 'projects', 'sales', 'purchasing', 'internal', 'configuration']);
    const entries = NAV_GROUPS.flatMap((group) => [...group.entries] as string[]);
    expect(new Set(entries).size).toBe(entries.length);
  });

  it('reads the stored choices and ignores damaged ones', () => {
    expect(parseNavGroupState('{"sales":true,"contacts":false,"other":true,"internal":"yes"}')).toEqual({ sales: true, contacts: false });
    expect(parseNavGroupState('not json')).toEqual({});
    expect(parseNavGroupState('null')).toEqual({});
    expect(parseNavGroupState(null)).toEqual({});
  });

  it('opens the workspace first; the choice of the user wins', () => {
    expect(isGroupOpen({}, 'workspace')).toBe(true);
    expect(isGroupOpen({}, 'sales')).toBe(false);
    expect(isGroupOpen({ workspace: false, sales: true }, 'workspace')).toBe(false);
    expect(isGroupOpen({ workspace: false, sales: true }, 'sales')).toBe(true);
  });

  it('lights one entry only: the longest matching address', () => {
    const urls = ['/clients', '/contacts/architects', '/contacts/owners', '/projects'];
    expect(activeNavUrl('/contacts/architects', urls)).toBe('/contacts/architects');
    expect(activeNavUrl('/clients/65f000000000000000000001', urls)).toBe('/clients');
    expect(activeNavUrl('/projects-archive', urls)).toBeNull();
    expect(activeNavUrl('/contacts', urls)).toBeNull();
  });
});
