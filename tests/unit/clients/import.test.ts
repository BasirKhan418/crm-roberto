import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';

import {
  buildRejectedRowsCsv,
  CLIENT_IMPORT_MAX_ROWS,
  ClientImportFileError,
  contactDuplicateKeys,
  contactFingerprint,
  guessClientImportMapping,
  identityOfPayload,
  matchHeader,
  nameKey,
  normalizeClientImportRow,
  parseCategory,
  parseClientImportFile,
  parseClientType,
  rowValues,
  setMappingField,
  splitPersonName,
  splitStreet,
} from '@/lib/clients/import';
import { createClientSchema } from '@/validators/client.schema';

const utf8 = (text: string) => new TextEncoder().encode(text);

function windows1252(text: string): Uint8Array {
  const table: Record<string, number> = { '€': 0x80, 'œ': 0x9c };
  return Uint8Array.from([...text].map((char) => table[char] ?? char.charCodeAt(0)));
}

async function fileError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ClientImportFileError) return error.code;
    throw error;
  }
  return 'none';
}

describe('reading the file', () => {
  it('reads a ";" CSV in UTF-8 with BOM, quotes and line breaks inside quotes', async () => {
    const table = await parseClientImportFile(utf8('﻿Nom;Prénom;E-mail;Notes\r\nDupont;Jean;jean@test.lu;"Rappeler ; lundi\r\nurgent"\r\n\r\nMüller;Anne;;\r\n'), 'contacts.csv');
    expect(table.headers).toEqual(['Nom', 'Prénom', 'E-mail', 'Notes']);
    expect(table.rows).toEqual([
      { row: 2, cells: ['Dupont', 'Jean', 'jean@test.lu', 'Rappeler ; lundi\r\nurgent'] },
      { row: 5, cells: ['Müller', 'Anne', '', ''] },
    ]);
  });

  it('reads a "," CSV without BOM and a Windows-1252 CSV', async () => {
    const comma = await parseClientImportFile(utf8('Company,Email\nACME SA,info@acme.lu\n'), 'export.csv');
    expect(comma.rows[0].cells).toEqual(['ACME SA', 'info@acme.lu']);
    const latin = await parseClientImportFile(windows1252("Société;Ville\nBéton & Fils;Esch-sur-Alzette\nMain d'œuvre 5 €;Differdange\n"), 'excel.csv');
    expect(latin.headers).toEqual(['Société', 'Ville']);
    expect(latin.rows.map((row) => row.cells[0])).toEqual(['Béton & Fils', "Main d'œuvre 5 €"]);
  });

  it('skips a title above the header row', async () => {
    const table = await parseClientImportFile(utf8('Export clients 2026;;\n;;\nRaison sociale;E-mail;Téléphone\nACME;a@acme.lu;+352 12 34\n'), 'x.csv');
    expect(table.headers).toEqual(['Raison sociale', 'E-mail', 'Téléphone']);
    expect(table.rows).toHaveLength(1);
  });

  it('reads the first filled sheet of an .xlsx, phone numbers written out', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), 'Vide');
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Société', 'Téléphone', 'Code postal'],
      ['ACME SA', 352621123456789, 1234],
    ]);
    sheet['B2'].w = '3.52621E+14';
    XLSX.utils.book_append_sheet(workbook, sheet, 'Contacts');
    const bytes = new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    const table = await parseClientImportFile(bytes, 'clients.XLSX');
    expect(table.sheetName).toBe('Contacts');
    expect(table.headers).toEqual(['Société', 'Téléphone', 'Code postal']);
    expect(table.rows).toEqual([{ row: 2, cells: ['ACME SA', '352621123456789', '1234'] }]);
  });

  it('refuses other files, empty files and more than the row limit', async () => {
    expect(await fileError(parseClientImportFile(utf8('a'), 'contacts.pdf'))).toBe('unsupported');
    expect(await fileError(parseClientImportFile(utf8('Nom;Prénom\n'), 'a.csv'))).toBe('empty');
    expect(await fileError(parseClientImportFile(utf8('\n\n'), 'a.csv'))).toBe('empty');
    const many = ['Nom', ...Array.from({ length: CLIENT_IMPORT_MAX_ROWS + 1 }, (_, index) => `Client ${index}`)].join('\n');
    expect(await fileError(parseClientImportFile(utf8(many), 'a.csv'))).toBe('tooManyRows');
    expect(await fileError(parseClientImportFile(new Uint8Array(6 * 1024 * 1024), 'a.csv'))).toBe('tooLarge');
  });
});

describe('header matching', () => {
  it('knows the French and English headers', () => {
    const cases: Record<string, string | null> = {
      Nom: 'lastName',
      'Prénom': 'firstName',
      'Société / Raison sociale': 'companyName',
      'Raison sociale': 'companyName',
      'E-mail': 'email',
      'Adresse e-mail': 'email',
      'Téléphone': 'phone',
      Mobile: 'mobilePhone',
      GSM: 'mobilePhone',
      Adresse: 'address',
      'Code postal': 'postalCode',
      'Ville / Localité': 'city',
      Pays: 'country',
      'N° TVA': 'vatNumber',
      'VAT number': 'vatNumber',
      'Type (Particulier / Société)': 'clientType',
      'Catégorie': 'category',
      Notes: 'notes',
      'First name': 'firstName',
      'Last name': 'lastName',
      'Company name': 'companyName',
      'Zip code': 'postalCode',
      'Full name': 'fullName',
      'Référence interne': null,
      '': null,
    };
    for (const [header, field] of Object.entries(cases)) expect(matchHeader(header), header).toBe(field);
  });

  it('maps each field once and moves a field when the user picks it for another column', () => {
    const mapping = guessClientImportMapping(['Nom', 'E-mail', 'Email (privé)', 'Ville']);
    expect(mapping).toEqual(['lastName', 'email', null, 'city']);
    expect(setMappingField(mapping, 2, 'email')).toEqual(['lastName', null, 'email', 'city']);
    expect(setMappingField(mapping, 0, null)).toEqual([null, 'email', null, 'city']);
    expect(rowValues(['  Dupont ', '', 'x@y.lu', 'Esch'], ['lastName', 'email', null, 'city'])).toEqual({ lastName: 'Dupont', city: 'Esch' });
  });
});

describe('row normalisation', () => {
  it('a person row gives a body the manual create accepts', () => {
    const payload = normalizeClientImportRow(
      { clientType: 'Particulier', lastName: 'Dupont', firstName: 'Jean', email: ' Jean.Dupont@Test.LU ', phone: '+352 621 123 456', mobilePhone: '691 000', address: '12, rue de la Gare', postalCode: 'L-1611', city: 'Luxembourg', country: 'Luxembourg', notes: 'Client fidèle' },
      { defaultRole: 'client' }
    );
    expect(payload).toEqual({
      clientType: 'individual',
      firstName: 'Jean',
      lastName: 'Dupont',
      email: 'jean.dupont@test.lu',
      privatePhone: '+352 621 123 456',
      mobilePhone: '691 000',
      addressDetails: { streetNumber: '12', streetName: 'rue de la Gare', postalCode: 'L-1611', city: 'Luxembourg', country: 'Luxembourg' },
      roles: ['client'],
      additionalDescription: 'Client fidèle',
    });
    expect(createClientSchema.safeParse(payload).success).toBe(true);
  });

  it('infers the type, fills the company name from the name column and splits full names', () => {
    expect(normalizeClientImportRow({ companyName: 'ACME SA', firstName: 'Paul', phone: '22 33', vatNumber: 'lu 1234 5678' })).toMatchObject({ clientType: 'company', companyName: 'ACME SA', firstName: 'Paul', companyPhone: '22 33', vatNumber: 'LU12345678' });
    expect(normalizeClientImportRow({ clientType: 'Société', lastName: 'Béton Fils' })).toEqual({ clientType: 'company', companyName: 'Béton Fils' });
    expect(normalizeClientImportRow({ fullName: 'DUPONT Jean' })).toMatchObject({ clientType: 'individual', firstName: 'Jean', lastName: 'DUPONT' });
    expect(normalizeClientImportRow({ lastName: 'Anne Muller' })).toMatchObject({ clientType: 'individual', firstName: 'Anne', lastName: 'Muller' });
    // Missing first name: the manual-create rule rejects the row (same message as the form).
    const noFirst = normalizeClientImportRow({ clientType: 'individual', lastName: 'Muller' });
    expect(createClientSchema.safeParse(noFirst).success).toBe(false);
  });

  it('reads the category as roles; an unknown one is kept so the row is rejected', () => {
    expect(parseCategory("Client, Maître d'ouvrage / architecte")).toEqual({ roles: ['client', 'owner', 'architect'], unknown: [] });
    expect(parseCategory('Fournisseurs; Sous-traitant')).toEqual({ roles: ['supplier', 'subcontractor'], unknown: [] });
    const payload = normalizeClientImportRow({ companyName: 'X', category: 'Client; VIP' }, { defaultRole: 'prospect' });
    expect(payload.roles).toEqual(['client', 'VIP']);
    expect(createClientSchema.safeParse(payload).success).toBe(false);
    expect(normalizeClientImportRow({ companyName: 'X' }, { defaultRole: 'prospect' }).roles).toEqual(['prospect']);
  });

  it('small parsers', () => {
    expect(parseClientType('Personne physique')).toBe('individual');
    expect(parseClientType('Company')).toBe('company');
    expect(parseClientType('autre')).toBeNull();
    expect(splitStreet('rue Principale')).toEqual({ streetName: 'rue Principale' });
    expect(splitStreet('7A route d’Arlon')).toEqual({ streetNumber: '7A', streetName: 'route d’Arlon' });
    expect(splitPersonName('Jean-Pierre')).toEqual({ lastName: 'Jean-Pierre' });
    expect(splitPersonName('Marie Claire Weber')).toEqual({ firstName: 'Marie', lastName: 'Claire Weber' });
  });
});

describe('duplicates', () => {
  it('same e-mail, same company name (whatever the case and dots), same person without e-mail', () => {
    expect(nameKey('ACME S.A.R.L.')).toBe(nameKey('Acme sarl'));
    const company = identityOfPayload({ clientType: 'company', companyName: 'ACME S.A.', email: 'Info@Acme.lu', companyPhone: '12' });
    expect(company.fullName).toBe('ACME S.A.');
    expect(contactDuplicateKeys(company).map((key) => key.key)).toEqual(['email:info@acme.lu', 'company:acme sa']);
    const person = identityOfPayload({ clientType: 'individual', firstName: 'Jean', lastName: 'Dupont', privatePhone: '+352 12 34', companyName: 'ACME' });
    expect(contactDuplicateKeys(person)).toEqual([{ kind: 'person', key: 'person:jean dupont|3521234' }]);
    expect(contactFingerprint(person)).toBe(contactFingerprint({ clientType: 'individual', fullName: 'Jean Dupont', companyName: 'ACME', phone: '+352 1234', email: null }));
  });
});

describe('rejected rows file', () => {
  it('a ";" CSV with BOM, quoted when needed', () => {
    const csv = buildRejectedRowsCsv({ headers: ['Nom', 'Notes'], lineLabel: 'Ligne', reasonLabel: 'Motif', rows: [{ row: 3, cells: ['Dupont', 'a; "b"'], reason: 'Prénom obligatoire' }] });
    expect(csv).toBe('﻿Ligne;Motif;Nom;Notes\r\n3;Prénom obligatoire;Dupont;"a; ""b"""\r\n');
  });
});
