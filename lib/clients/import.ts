/**
 * Contact import (« Importer » on the contacts pages): reads a .csv / .xlsx file, finds the columns from French or
 * English headers, turns each row into the body of a manual create (validators/client.schema.ts createClientSchema)
 * and gives the keys used to find duplicates. Pure and client-safe: the dialog parses the file in the browser, the
 * route (app/api/clients/import) validates and creates the rows. The xlsx library is loaded only for .xlsx files.
 */
import { decodeText, detectSeparator, parseCsv } from '@/lib/tenders/extract/csv';
import { CLIENT_ROLES, type ClientRole } from '@/lib/clients/roles';
import { contactsMessages } from '@/lib/i18n/contacts-messages';

export const CLIENT_IMPORT_MAX_ROWS = 2000;
export const CLIENT_IMPORT_MAX_BYTES = 5 * 1024 * 1024;

export const CLIENT_IMPORT_FIELDS = [
  'clientType',
  'companyName',
  'title',
  // Client report 17 Dec 2026 (R24): job title (fonction / poste) and website.
  'jobTitle',
  'website',
  'lastName',
  'firstName',
  'fullName',
  'email',
  'phone',
  'mobilePhone',
  'address',
  'postalCode',
  'city',
  'country',
  'vatNumber',
  'rcsNumber',
  'category',
  'notes',
] as const;
export type ClientImportField = (typeof CLIENT_IMPORT_FIELDS)[number];

/** One column → the field it fills (null: ignored). */
export type ClientImportMapping = Array<ClientImportField | null>;

export type ClientImportTable = {
  headers: string[];
  /** `row`: 1-based line of the file (sheet row for .xlsx), as the user sees it in Excel. */
  rows: Array<{ row: number; cells: string[] }>;
  sheetName?: string | null;
};

export type ClientImportFileErrorCode = 'unsupported' | 'tooLarge' | 'empty' | 'tooManyRows' | 'unreadable';

export class ClientImportFileError extends Error {
  readonly code: ClientImportFileErrorCode;
  constructor(code: ClientImportFileErrorCode) {
    super(code);
    this.code = code;
    this.name = 'ClientImportFileError';
  }
}

/** Body of a manual create, before validation (the route runs createClientSchema on it). */
export type ClientImportPayload = {
  clientType: 'company' | 'individual';
  companyName?: string;
  title?: string;
  jobTitle?: string;
  website?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  companyPhone?: string;
  privatePhone?: string;
  mobilePhone?: string;
  addressDetails?: { streetNumber?: string; streetName?: string; postalCode?: string; city?: string; country?: string };
  vatNumber?: string;
  rcsNumber?: string;
  /** Known roles; an unknown category stays as typed so the validation rejects the row (never dropped silently). */
  roles?: string[];
  additionalDescription?: string;
};

// ---------------------------------------------------------------------------------------------------------------
// Text helpers

/** Lowercase, accents and punctuation removed, single spaces: "N° TVA" → "n tva", "Société / Raison sociale" → "societe raison sociale". */
export function normalizeHeader(value: string): string {
  return value
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Comparison key of a name: "ACME S.A.R.L." and "Acme sàrl" give the same key. */
export function nameKey(value: string | null | undefined): string {
  if (!value) return '';
  return normalizeHeader(value.replace(/\./g, ''));
}

function clean(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text === '' ? undefined : text;
}

function digits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D+/g, '');
}

// ---------------------------------------------------------------------------------------------------------------
// File reading

function fileKind(fileName: string): 'csv' | 'xlsx' | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'csv';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'xlsx';
  return null;
}

function isEmptyRow(cells: readonly string[]): boolean {
  return cells.every((cell) => cell.trim() === '');
}

/** CSV text (already decoded) → rows of cells with their 1-based line. */
export function readCsvText(text: string): Array<{ row: number; cells: string[] }> {
  const separator = detectSeparator(text);
  return parseCsv(text, separator).map((line) => ({ row: line.line, cells: line.cells }));
}

/** First sheet holding data. Whole numbers shown in scientific notation (phone numbers) are written out in full. */
async function readXlsx(bytes: Uint8Array): Promise<{ rows: Array<{ row: number; cells: string[] }>; sheetName: string | null }> {
  const XLSX = await import('xlsx');
  let workbook: import('xlsx').WorkBook;
  try {
    workbook = XLSX.read(bytes, { type: 'array', cellDates: false, cellNF: false, cellText: true });
  } catch {
    throw new ClientImportFileError('unreadable');
  }
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    if (range.e.r - range.s.r > CLIENT_IMPORT_MAX_ROWS + 50) throw new ClientImportFileError('tooManyRows');
    const rows: Array<{ row: number; cells: string[] }> = [];
    for (let r = range.s.r; r <= range.e.r; r += 1) {
      const cells: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })] as import('xlsx').CellObject | undefined;
        if (!cell) {
          cells.push('');
          continue;
        }
        const formatted = String(cell.w ?? cell.v ?? '');
        const wholeNumber = cell.t === 'n' && typeof cell.v === 'number' && Number.isInteger(cell.v) && Math.abs(cell.v) < 1e16;
        cells.push(wholeNumber && /e[+-]?\d/i.test(formatted) ? String(cell.v) : formatted);
      }
      rows.push({ row: r + 1, cells });
    }
    if (rows.some((row) => !isEmptyRow(row.cells))) return { rows, sheetName };
  }
  return { rows: [], sheetName: null };
}

/** How many headers of a row are known (used to find the header row below a title). */
/** True when a header names a known field (the contact fields by default; F1: the catalogue import passes its own). */
export type KnownHeader = (header: string) => boolean;

const isContactHeader: KnownHeader = (header) => matchHeader(header) !== null;

function knownHeaderCount(cells: readonly string[], isKnown: KnownHeader): number {
  return cells.filter((cell) => isKnown(cell)).length;
}

/** Rows of a file → headers + data rows. The header row is the one, among the first 10 filled rows, with the most known headers. */
export function toImportTable(rawRows: ReadonlyArray<{ row: number; cells: string[] }>, sheetName: string | null = null, isKnown: KnownHeader = isContactHeader): ClientImportTable {
  const filled = rawRows.filter((row) => !isEmptyRow(row.cells));
  if (filled.length === 0) throw new ClientImportFileError('empty');
  let headerIndex = 0;
  let best = -1;
  filled.slice(0, 10).forEach((row, index) => {
    const count = knownHeaderCount(row.cells, isKnown);
    if (count > best) {
      best = count;
      headerIndex = index;
    }
  });
  const width = Math.max(...filled.map((row) => row.cells.length));
  const pad = (cells: string[]) => Array.from({ length: width }, (_, index) => (cells[index] ?? '').trim());
  const headers = pad(filled[headerIndex].cells);
  const rows = filled.slice(headerIndex + 1).map((row) => ({ row: row.row, cells: pad(row.cells) }));
  if (rows.length === 0) throw new ClientImportFileError('empty');
  if (rows.length > CLIENT_IMPORT_MAX_ROWS) throw new ClientImportFileError('tooManyRows');
  return { headers, rows, sheetName };
}

/** A .csv (";" or ",", UTF-8 with or without BOM, Windows-1252) or .xlsx file → table. */
export async function parseClientImportFile(bytes: Uint8Array, fileName: string, isKnown: KnownHeader = isContactHeader): Promise<ClientImportTable> {
  const kind = fileKind(fileName);
  if (!kind) throw new ClientImportFileError('unsupported');
  if (bytes.byteLength > CLIENT_IMPORT_MAX_BYTES) throw new ClientImportFileError('tooLarge');
  if (kind === 'csv') return toImportTable(readCsvText(decodeText(bytes)), null, isKnown);
  const sheet = await readXlsx(bytes);
  return toImportTable(sheet.rows, sheet.sheetName, isKnown);
}

// ---------------------------------------------------------------------------------------------------------------
// Header matching

/** Header synonyms (normalized with normalizeHeader), French and English. */
const HEADER_SYNONYMS: Record<ClientImportField, string[]> = {
  clientType: ['type', 'type de client', 'type client', 'client type', 'type de contact', 'contact type', 'particulier societe', 'societe particulier', 'nature', 'forme', 'kind', 'customer type'],
  companyName: ['societe', 'raison sociale', 'entreprise', 'nom de la societe', 'nom societe', 'nom de l entreprise', 'nom entreprise', 'company', 'company name', 'organisation', 'organization', 'business name', 'firme', 'denomination', 'account name'],
  title: ['civilite', 'titre', 'title', 'salutation', 'mr mrs', 'm mme'],
  // Client report 17 Dec 2026 (R24).
  jobTitle: ['fonction', 'poste', 'fonction du contact', 'poste occupe', 'intitule du poste', 'job title', 'jobtitle', 'job', 'position', 'occupation', 'profession'],
  website: ['site web', 'site internet', 'site', 'web', 'website', 'web site', 'url', 'site url', 'adresse du site', 'adresse web', 'adresse internet', 'adresse du site web', 'homepage', 'internet', 'www'],
  lastName: ['nom', 'nom de famille', 'last name', 'lastname', 'surname', 'family name', 'nom du contact'],
  firstName: ['prenom', 'first name', 'firstname', 'given name', 'prenom du contact'],
  fullName: ['nom complet', 'nom et prenom', 'nom prenom', 'prenom nom', 'full name', 'fullname', 'name', 'contact', 'contact name', 'client', 'nom du client', 'customer', 'customer name', 'interlocuteur', 'personne de contact', 'contact principal', 'gestionnaire de flotte', 'contact person', 'fleet manager'],
  email: ['e mail', 'email', 'mail', 'courriel', 'adresse e mail', 'adresse email', 'adresse mail', 'email address', 'e mail address'],
  phone: ['telephone', 'tel', 'phone', 'phone number', 'numero de telephone', 'n telephone', 'telephone fixe', 'tel fixe', 'telephone bureau', 'office phone', 'business phone', 'landline', 'work phone'],
  mobilePhone: ['mobile', 'portable', 'gsm', 'telephone mobile', 'telephone portable', 'tel mobile', 'tel portable', 'cell', 'cellphone', 'cell phone', 'mobile phone', 'natel'],
  address: ['adresse', 'address', 'rue', 'street', 'adresse postale', 'street address', 'address line 1', 'adresse 1', 'adresse ligne 1', 'numero et rue', 'n et rue'],
  postalCode: ['code postal', 'cp', 'postal code', 'zip', 'zip code', 'postcode', 'npa'],
  city: ['ville', 'localite', 'city', 'town', 'commune', 'locality'],
  country: ['pays', 'country'],
  vatNumber: ['n tva', 'no tva', 'n de tva', 'numero tva', 'numero de tva', 'tva', 'tva intracommunautaire', 'n tva intracommunautaire', 'vat', 'vat number', 'vat no', 'vat id', 'tax id', 'n identification tva'],
  rcsNumber: ['rcs', 'n rcs', 'no rcs', 'numero rcs', 'registre de commerce', 'trade register', 'company number', 'registration number'],
  category: ['categorie', 'category', 'role', 'roles', 'categorie de contact', 'type de relation', 'relation', 'groupe', 'group'],
  notes: ['notes', 'note', 'remarque', 'remarques', 'commentaire', 'commentaires', 'comment', 'comments', 'description', 'observations', 'observation', 'infos', 'informations'],
};

const EXACT = new Map<string, ClientImportField>();
for (const field of CLIENT_IMPORT_FIELDS) for (const synonym of HEADER_SYNONYMS[field]) if (!EXACT.has(synonym)) EXACT.set(synonym, field);

/** Synonyms, longest first: "adresse email" is tried before "adresse". */
const BY_LENGTH = [...EXACT.entries()].sort((a, b) => b[0].length - a[0].length);

/**
 * The field of one header: exact synonym, else the longest synonym the header starts with ("Type (Particulier /
 * Société)" → type), else the longest synonym found as whole words inside it ("Ville / Localité" → city).
 */
export function matchHeader(header: string): ClientImportField | null {
  const key = normalizeHeader(header);
  if (!key) return null;
  const exact = EXACT.get(key);
  if (exact) return exact;
  const padded = ` ${key} `;
  const prefix = BY_LENGTH.find(([synonym]) => synonym.length >= 2 && padded.startsWith(` ${synonym} `));
  if (prefix) return prefix[1];
  const inside = BY_LENGTH.find(([synonym]) => synonym.length >= 4 && padded.includes(` ${synonym} `));
  return inside ? inside[1] : null;
}

/**
 * Client report 17 Dec 2026 (R23): a column found as the client type ("Type") holds the type only when its values read
 * as particulier / société (individual / company); a "Type" column holding "Client", "Fournisseur", "Architecte"…
 * is the category. Most of the filled values must read as a type; a column without values keeps the type.
 */
export function columnHoldsClientTypes(values: ReadonlyArray<string | null | undefined>): boolean {
  const filled = values.map((value) => clean(value)).filter((value): value is string => value !== undefined);
  if (filled.length === 0) return true;
  const types = filled.filter((value) => parseClientType(value) !== null).length;
  return types * 2 >= filled.length;
}

/**
 * Column → field, each field used once (the first column wins; a column named after the field wins over one taken
 * from the "Type" column). With the data rows, a "Type" column holding categories becomes the category (R23).
 */
export function guessClientImportMapping(headers: readonly string[], rows?: ReadonlyArray<{ cells: readonly string[] }>): ClientImportMapping {
  const fields = headers.map((header) => matchHeader(header));
  if (rows && rows.length > 0) {
    fields.forEach((field, column) => {
      if (field !== 'clientType') return;
      if (!columnHoldsClientTypes(rows.map((row) => row.cells[column]))) fields[column] = 'category';
    });
  }
  const used = new Set<ClientImportField>();
  // Columns whose header names the category come first, so a real "Catégorie" column keeps the category.
  const ownCategory = headers.findIndex((header) => matchHeader(header) === 'category');
  const result: ClientImportMapping = headers.map(() => null);
  const order = headers.map((_, index) => index);
  if (ownCategory >= 0) order.sort((a, b) => (a === ownCategory ? -1 : b === ownCategory ? 1 : a - b));
  for (const column of order) {
    const field = fields[column];
    if (!field || used.has(field)) continue;
    used.add(field);
    result[column] = field;
  }
  return result;
}

/** Assigns `field` to `column`, freeing the column that held it before. */
export function setMappingField(mapping: ClientImportMapping, column: number, field: ClientImportField | null): ClientImportMapping {
  return mapping.map((current, index) => {
    if (index === column) return field;
    return field && current === field ? null : current;
  });
}

export function rowValues(cells: readonly string[], mapping: ClientImportMapping): Partial<Record<ClientImportField, string>> {
  const values: Partial<Record<ClientImportField, string>> = {};
  mapping.forEach((field, index) => {
    const value = clean(cells[index]);
    if (field && value !== undefined) values[field] = value;
  });
  return values;
}

// ---------------------------------------------------------------------------------------------------------------
// Row normalisation

const INDIVIDUAL_WORDS = new Set(['particulier', 'particuliers', 'prive', 'privee', 'personne', 'personne physique', 'individual', 'individuel', 'person', 'private', 'consumer', 'b2c', 'p', 'i']);
const COMPANY_WORDS = new Set([
  'societe', 'societes', 'entreprise', 'entreprises', 'company', 'companies', 'business', 'professionnel', 'professionnels', 'pro', 'personne morale', 'organisation', 'organization', 'b2b', 's', 'c', 'e',
  // Client report 17 Dec 2026 (R23): legal forms also read as a company.
  'sarl', 'sa', 'sas', 'sasu', 'eurl', 'snc', 'scs', 'sc', 'sprl', 'srl', 'asbl', 'gmbh', 'ltd', 'llc', 'inc', 'corp', 'secs', 'sci',
]);

export function parseClientType(value: string | null | undefined): 'company' | 'individual' | null {
  const key = normalizeHeader(value ?? '');
  if (!key) return null;
  if (INDIVIDUAL_WORDS.has(key)) return 'individual';
  if (COMPANY_WORDS.has(key)) return 'company';
  return null;
}

/** Role labels (EN / FR, singular and plural category names) plus a few usual words → role. */
const ROLE_WORDS: Map<string, ClientRole> = (() => {
  const words = new Map<string, ClientRole>();
  const add = (label: unknown, role: ClientRole) => {
    if (typeof label === 'string' && label) words.set(normalizeHeader(label), role);
  };
  for (const locale of ['en', 'fr'] as const) {
    const roles = contactsMessages[locale].clientRoles as Record<string, unknown>;
    for (const role of CLIENT_ROLES) add(roles[role], role);
    const categories = (contactsMessages[locale].contacts as Record<string, unknown>).categories as Record<string, unknown>;
    const plural: Record<string, ClientRole> = { prospects: 'prospect', clients: 'client', owners: 'owner', project_managers: 'project_manager', architects: 'architect', suppliers: 'supplier', subcontractors: 'subcontractor', insurers: 'insurer', experts: 'automotive_expert', leasing_companies: 'leasing_company', partners: 'partner' };
    for (const [category, role] of Object.entries(plural)) add(categories[category], role);
  }
  for (const role of CLIENT_ROLES) words.set(normalizeHeader(role), role);
  const extra: Array<[string, ClientRole]> = [
    ['customer', 'client'], ['customers', 'client'], ['partenaire', 'partner'], ['partenaires', 'partner'], ['partner', 'partner'],
    ['fournisseurs', 'supplier'], ['soustraitant', 'subcontractor'], ['sous traitants', 'subcontractor'], ['moa', 'owner'], ['moe', 'project_manager'], ['bet', 'engineering_office'],
    ['assureur', 'insurer'], ['expert', 'automotive_expert'], ['leasing', 'leasing_company'], ['architecte', 'architect'],
  ];
  for (const [word, role] of extra) words.set(word, role);
  return words;
})();

/** "Client, Architecte" → ["client", "architect"]; unknown words are kept as typed. */
export function parseCategory(value: string | null | undefined): { roles: ClientRole[]; unknown: string[] } {
  const roles: ClientRole[] = [];
  const unknown: string[] = [];
  for (const part of (value ?? '').split(/[,;|/\n]+/)) {
    const text = part.trim();
    if (!text) continue;
    const role = ROLE_WORDS.get(normalizeHeader(text));
    if (role) {
      if (!roles.includes(role)) roles.push(role);
    } else {
      unknown.push(text);
    }
  }
  return { roles, unknown };
}

/** "12, rue de la Gare" / "12 rue de la Gare" → number + street. */
export function splitStreet(value: string): { streetNumber?: string; streetName: string } {
  const match = value.match(/^(\d+[a-zA-Z]?(?:\s*[-/]\s*\d+[a-zA-Z]?)?)\s*,?\s+(.+)$/);
  if (match) return { streetNumber: match[1].replace(/\s+/g, ''), streetName: match[2].trim() };
  return { streetName: value };
}

/**
 * "DUPONT Jean" → last name DUPONT (the word in capitals), "Jean Dupont" → first word = first name, rest = last name.
 * One word: last name only.
 */
export function splitPersonName(value: string): { firstName?: string; lastName?: string } {
  const words = value.split(' ').filter(Boolean);
  if (words.length === 0) return {};
  if (words.length === 1) return { lastName: words[0] };
  const isUpper = (word: string) => word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase();
  const upper = words.filter(isUpper);
  if (upper.length > 0 && upper.length < words.length) {
    return { lastName: upper.join(' '), firstName: words.filter((word) => !isUpper(word)).join(' ') };
  }
  return { firstName: words[0], lastName: words.slice(1).join(' ') };
}

function firstEmail(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return clean(value.replace(/^mailto:/i, '').split(/[;,\s]+/).find(Boolean)?.toLowerCase());
}

/**
 * One row (field → text) → the create body. Type: the "Type" column, else company when a company name is given, else
 * individual. A company without company name takes the name column; a person without first / last name has the
 * full name split. No category: `defaultRole` (the role of the page the import was started from).
 */
export function normalizeClientImportRow(values: Partial<Record<ClientImportField, string>>, options: { defaultRole?: ClientRole | null } = {}): ClientImportPayload {
  const v = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, clean(value)])) as Partial<Record<ClientImportField, string>>;
  const clientType = parseClientType(v.clientType) ?? (v.companyName ? 'company' : v.firstName || v.lastName || v.fullName ? 'individual' : 'company');
  const payload: ClientImportPayload = { clientType };

  let firstName = v.firstName;
  let lastName = v.lastName;
  let companyName = v.companyName;
  if (clientType === 'company') {
    if (!companyName) {
      companyName = v.fullName ?? ([firstName, lastName].filter(Boolean).join(' ') || undefined);
      if (!v.fullName) {
        firstName = undefined;
        lastName = undefined;
      }
    } else if (!firstName && !lastName && v.fullName && v.fullName !== companyName) {
      // Garage report 18 Dec 2026 (FG1): a company with a « Contact » column keeps that person (fleet manager…).
      ({ firstName, lastName } = splitPersonName(v.fullName));
    }
  } else if (!firstName && !lastName && v.fullName) {
    ({ firstName, lastName } = splitPersonName(v.fullName));
  } else if (!firstName && lastName && !v.fullName && lastName.includes(' ')) {
    // A single "Nom" column holding "Jean Dupont".
    ({ firstName, lastName } = splitPersonName(lastName));
  }
  if (companyName) payload.companyName = companyName;
  if (firstName) payload.firstName = firstName;
  if (lastName) payload.lastName = lastName;
  if (v.title) payload.title = v.title;
  // Client report 17 Dec 2026 (R24).
  if (v.jobTitle) payload.jobTitle = v.jobTitle;
  if (v.website) payload.website = v.website;

  const email = firstEmail(v.email);
  if (email) payload.email = email;

  if (v.phone) {
    if (clientType === 'company') payload.companyPhone = v.phone;
    else payload.privatePhone = v.phone;
  }
  if (v.mobilePhone) payload.mobilePhone = v.mobilePhone;

  const address: NonNullable<ClientImportPayload['addressDetails']> = {};
  if (v.address) Object.assign(address, splitStreet(v.address));
  if (v.postalCode) address.postalCode = v.postalCode;
  if (v.city) address.city = v.city;
  if (v.country) address.country = v.country;
  if (Object.keys(address).length > 0) payload.addressDetails = address;

  if (v.vatNumber) payload.vatNumber = v.vatNumber.replace(/\s+/g, '').toUpperCase();
  if (v.rcsNumber) payload.rcsNumber = v.rcsNumber.replace(/\s+/g, ' ').toUpperCase();

  // Client report 17 Dec 2026 (R23): in a "Type" column read as the client type, a value that is not a type
  // ("Architecte", "Fournisseur"…) is that row's category, never dropped.
  const typeAsCategory = v.clientType && parseClientType(v.clientType) === null && !v.category ? v.clientType : undefined;
  const category = parseCategory(v.category ?? typeAsCategory);
  const roles: string[] = [...category.roles, ...category.unknown];
  if (roles.length === 0 && options.defaultRole) roles.push(options.defaultRole);
  if (roles.length > 0) payload.roles = roles;

  if (v.notes) payload.additionalDescription = v.notes;
  return payload;
}

// ---------------------------------------------------------------------------------------------------------------
// Duplicates

/** What identifies a contact, as stored (fullName and phone computed as the repository does on create). */
export type ContactIdentity = {
  clientType?: 'company' | 'individual' | null;
  fullName?: string | null;
  email?: string | null;
  companyName?: string | null;
  phone?: string | null;
};

/** The stored identity of a create body (same rules as normalizeClientPayload in db/repository/client.ts). */
export function identityOfPayload(payload: {
  clientType?: 'company' | 'individual';
  companyName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  responsibleEmail?: string | null;
  phone?: string | null;
  companyPhone?: string | null;
  privatePhone?: string | null;
  mobilePhone?: string | null;
}): ContactIdentity {
  const clientType = payload.clientType ?? 'company';
  const computed = clientType === 'company' ? payload.companyName : [payload.firstName, payload.lastName].filter(Boolean).join(' ');
  return {
    clientType,
    fullName: payload.fullName?.trim() || computed || 'Client',
    email: (payload.responsibleEmail ?? payload.email ?? null)?.toLowerCase() ?? null,
    companyName: payload.companyName ?? null,
    phone: clientType === 'company' ? payload.companyPhone ?? payload.mobilePhone ?? payload.phone ?? null : payload.privatePhone ?? payload.mobilePhone ?? payload.phone ?? null,
  };
}

export type DuplicateKind = 'email' | 'company' | 'person';

/**
 * Keys that make two contacts the same: the e-mail, the company name (companies), and for a person without e-mail
 * the name with the phone number.
 */
export function contactDuplicateKeys(identity: ContactIdentity): Array<{ kind: DuplicateKind; key: string }> {
  const keys: Array<{ kind: DuplicateKind; key: string }> = [];
  const email = identity.email?.trim().toLowerCase();
  if (email) keys.push({ kind: 'email', key: `email:${email}` });
  const company = nameKey(identity.companyName);
  if (identity.clientType !== 'individual' && company) keys.push({ kind: 'company', key: `company:${company}` });
  if (identity.clientType === 'individual' && !email) {
    const name = nameKey(identity.fullName);
    if (name) keys.push({ kind: 'person', key: `person:${name}|${digits(identity.phone)}` });
  }
  return keys;
}

/** The same contact field for field (name, e-mail, company, phone): a row imported before, met again on a retry. */
export function contactFingerprint(identity: ContactIdentity): string {
  return [nameKey(identity.fullName), identity.email?.trim().toLowerCase() ?? '', nameKey(identity.companyName), digits(identity.phone)].join('|');
}

// ---------------------------------------------------------------------------------------------------------------
// Rejected rows file

function csvCell(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The rejected rows as a CSV Excel opens in French (";" separator, UTF-8 BOM): line, reason, then the file columns. */
export function buildRejectedRowsCsv(params: { headers: readonly string[]; lineLabel: string; reasonLabel: string; rows: ReadonlyArray<{ row: number; cells: readonly string[]; reason: string }> }): string {
  const lines = [[params.lineLabel, params.reasonLabel, ...params.headers].map(csvCell).join(';')];
  for (const row of params.rows) lines.push([String(row.row), row.reason, ...row.cells].map(csvCell).join(';'));
  return `﻿${lines.join('\r\n')}\r\n`;
}
