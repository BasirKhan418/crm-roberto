import { describe, expect, it } from 'vitest';

import { CLIENT_ROLES, clientRolesOf, isClientRole } from '@/lib/clients/roles';

describe('client roles (report v3 I22)', () => {
  it('knows the four roles', () => {
    expect(CLIENT_ROLES).toEqual(['owner', 'bill_to', 'architect', 'general_contractor']);
    expect(isClientRole('architect')).toBe(true);
    expect(isClientRole('plumber')).toBe(false);
    expect(isClientRole(null)).toBe(false);
  });

  it('keeps known roles once, in order', () => {
    expect(clientRolesOf(['architect', 'owner', 'x', 'owner'])).toEqual(['owner', 'architect']);
    expect(clientRolesOf(undefined)).toEqual([]);
    expect(clientRolesOf('owner')).toEqual([]);
  });
});
