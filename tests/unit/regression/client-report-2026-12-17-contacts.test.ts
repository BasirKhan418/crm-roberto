/**
 * Client report 17 Dec 2026, contacts import:
 *  - R23: a "Type" column is the client type only when its values read as particulier / société; a "Type" column
 *    holding categories (Client, Fournisseur…) fills the category;
 *  - R24: job title (fonction / poste) and website (site web / url) are found from French and English headers and
 *    reach the create body; the create / update validators keep them.
 */
import { describe, expect, it } from 'vitest';

import {
  CLIENT_IMPORT_FIELDS,
  columnHoldsClientTypes,
  guessClientImportMapping,
  matchHeader,
  normalizeClientImportRow,
  parseClientType,
  rowValues,
} from '@/lib/clients/import';
import { createClientSchema, updateClientSchema } from '@/validators/client.schema';

const rowsOf = (...values: string[][]) => values.map((cells) => ({ cells }));

describe('R23: the "Type" column, decided from its values', () => {
  it('keeps a category written in a mixed "Type" column as that row\'s category (browser re-test)', () => {
    const architect = normalizeClientImportRow({ fullName: 'Marc Weber', clientType: 'Architecte' });
    expect(architect.roles).toEqual(['architect']);
    const person = normalizeClientImportRow({ fullName: 'Sophie Klein', clientType: 'Particulier' });
    expect(person.clientType).toBe('individual');
    expect(person.roles).toBeUndefined();
  });

  it('particulier / société values keep the client type', () => {
    const mapping = guessClientImportMapping(['Type', 'Nom'], rowsOf(['Particulier', 'Dupont'], ['Société', 'ACME'], ['', 'X']));
    expect(mapping).toEqual(['clientType', 'lastName']);
  });

  it('English and legal-form values also read as a type', () => {
    expect(columnHoldsClientTypes(['Individual', 'Company', 'company'])).toBe(true);
    expect(columnHoldsClientTypes(['SARL', 'S.A.', 'Particulier'])).toBe(true);
    expect(parseClientType('SARL')).toBe('company');
    expect(parseClientType('Entreprise')).toBe('company');
  });

  it('category values make the "Type" column the category', () => {
    const headers = ['Type', 'Société', 'E-mail'];
    const rows = rowsOf(['Client', 'ACME', 'a@acme.lu'], ['Fournisseur', 'Béton SA', ''], ['Architecte', 'Plans SARL', '']);
    const mapping = guessClientImportMapping(headers, rows);
    expect(mapping).toEqual(['category', 'companyName', 'email']);
    const payload = normalizeClientImportRow(rowValues(rows[1].cells, mapping), { defaultRole: 'client' });
    expect(payload).toMatchObject({ clientType: 'company', companyName: 'Béton SA', roles: ['supplier'] });
  });

  it('a mostly non-type column is the category even with one stray type word', () => {
    expect(columnHoldsClientTypes(['Client', 'Fournisseur', 'Société'])).toBe(false);
    expect(columnHoldsClientTypes(['', '  '])).toBe(true);
  });

  it('a real « Catégorie » column keeps the category; the "Type" column of categories is then left out', () => {
    const mapping = guessClientImportMapping(['Type', 'Société', 'Catégorie'], rowsOf(['Client', 'ACME', 'Partenaire']));
    expect(mapping).toEqual([null, 'companyName', 'category']);
  });

  it('without rows (headers only) the old guess stays', () => {
    expect(guessClientImportMapping(['Type', 'Société'])).toEqual(['clientType', 'companyName']);
  });
});

describe('R24: job title and website', () => {
  it('are import fields', () => {
    expect(CLIENT_IMPORT_FIELDS).toContain('jobTitle');
    expect(CLIENT_IMPORT_FIELDS).toContain('website');
  });

  it.each([
    ['Fonction', 'jobTitle'],
    ['Poste', 'jobTitle'],
    ['Fonction du contact', 'jobTitle'],
    ['Job title', 'jobTitle'],
    ['Position', 'jobTitle'],
    ['Site web', 'website'],
    ['Site Internet', 'website'],
    ['URL', 'website'],
    ['Website', 'website'],
    ['Adresse internet', 'website'],
  ] as const)('header « %s » → %s', (header, field) => {
    expect(matchHeader(header)).toBe(field);
  });

  it('the usual headers keep their field', () => {
    expect(matchHeader('Code postal')).toBe('postalCode');
    expect(matchHeader('Civilité')).toBe('title');
    expect(matchHeader('Adresse')).toBe('address');
    expect(matchHeader('Téléphone')).toBe('phone');
  });

  it('reach the create body', () => {
    const headers = ['Société', 'Fonction', 'Site web'];
    const mapping = guessClientImportMapping(headers, rowsOf(['ACME', 'Gérant', 'www.acme.lu']));
    expect(mapping).toEqual(['companyName', 'jobTitle', 'website']);
    const payload = normalizeClientImportRow(rowValues(['ACME', ' Gérant ', 'www.acme.lu'], mapping));
    expect(payload).toMatchObject({ clientType: 'company', companyName: 'ACME', jobTitle: 'Gérant', website: 'www.acme.lu' });
  });

  it('the validators keep them (create) and allow clearing them (update)', () => {
    const created = createClientSchema.parse({ clientType: 'company', companyName: 'ACME', jobTitle: 'Gérant', website: 'https://acme.lu' });
    expect(created).toMatchObject({ jobTitle: 'Gérant', website: 'https://acme.lu' });
    const updated = updateClientSchema.parse({ jobTitle: '', website: 'www.acme.lu' });
    expect(updated).toMatchObject({ jobTitle: null, website: 'www.acme.lu' });
  });
});
