import { describe, expect, it } from 'vitest';

import { CLIENT_ROLES, clientRolesOf, isClientRole, isSupplierSideOnly, offeredClientRoles, supplierSideRolesOf, toggleClientRole } from '@/lib/clients/roles';

describe('contact roles', () => {
  it('a client and a project owner are two different roles', () => {
    expect(CLIENT_ROLES).toContain('client');
    expect(CLIENT_ROLES).toContain('owner');
    expect(isClientRole('subcontractor')).toBe(true);
    expect(isClientRole('plumber')).toBe(false);
    expect(isClientRole(null)).toBe(false);
  });

  it('keeps known roles once, in order; a client is no longer a prospect', () => {
    expect(clientRolesOf(['architect', 'owner', 'x', 'owner'])).toEqual(['owner', 'architect']);
    expect(clientRolesOf(['supplier', 'prospect', 'client'])).toEqual(['client', 'supplier']);
    expect(clientRolesOf(undefined)).toEqual([]);
    expect(clientRolesOf('owner')).toEqual([]);
  });

  it('toggles one role without touching the others; client and prospect exclude each other', () => {
    expect(toggleClientRole(['client', 'supplier'], 'owner')).toEqual(['client', 'owner', 'supplier']);
    expect(toggleClientRole(['client', 'owner'], 'owner')).toEqual(['client']);
    expect(toggleClientRole(['client'], 'prospect')).toEqual(['prospect']);
    expect(toggleClientRole(['prospect', 'supplier'], 'client')).toEqual(['client', 'supplier']);
  });

  it('knows a contact that is only bought from', () => {
    expect(isSupplierSideOnly(['supplier', 'subcontractor'])).toBe(true);
    expect(isSupplierSideOnly(['supplier', 'client'])).toBe(false);
    expect(isSupplierSideOnly([])).toBe(false);
    expect(supplierSideRolesOf(['owner', 'subcontractor'])).toEqual(['subcontractor']);
  });

  it('offers the building roles to building trades only, and the supplier roles to those who may create suppliers', () => {
    expect(offeredClientRoles({ buildingTrade: true, canUseSuppliers: true })).toEqual(['prospect', 'client', 'bill_to', 'owner', 'project_manager', 'architect', 'engineering_office', 'supplier', 'subcontractor', 'general_contractor', 'partner']);
    expect(offeredClientRoles({ buildingTrade: false, canUseSuppliers: true })).toEqual(['prospect', 'client', 'supplier', 'subcontractor', 'partner']);
    expect(offeredClientRoles({ buildingTrade: false, canUseSuppliers: false })).toEqual(['prospect', 'client', 'partner']);
    // A role the contact already has is never hidden.
    expect(offeredClientRoles({ buildingTrade: false, canUseSuppliers: false, current: ['architect', 'supplier'] })).toEqual(['prospect', 'client', 'architect', 'supplier', 'partner']);
  });

  it('offers the automotive roles to garages only (requirements §2)', () => {
    expect(offeredClientRoles({ buildingTrade: false, garageTrade: true, canUseSuppliers: true })).toEqual(['prospect', 'client', 'supplier', 'subcontractor', 'insurer', 'automotive_expert', 'leasing_company', 'fleet_manager', 'partner']);
    expect(offeredClientRoles({ buildingTrade: true, canUseSuppliers: true })).not.toContain('insurer');
    // One contact, several roles: an insurer that is also a client stays one record.
    expect(clientRolesOf(['insurer', 'client'])).toEqual(['client', 'insurer']);
    expect(CLIENT_ROLES).toEqual(expect.arrayContaining(['insurer', 'automotive_expert', 'leasing_company', 'fleet_manager']));
  });
});
