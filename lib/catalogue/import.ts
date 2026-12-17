/**
 * Client report 17 Dec 2026 (F1): catalogue import (products and services) from an Excel (.xlsx) or CSV file.
 * Pure and browser-safe: the file is read in the browser (same reader as the contact import, lib/clients/import.ts),
 * each row becomes a manual-create body (validators/catalogue.schema.ts) and POST /api/catalogue/import checks
 * (preview) then creates the rows.
 *
 * Amounts are read as written in French or English ("1 234,50 €", "1,234.50", "12.5"); prices are sent in cents like
 * the product form. A file exported from ROBY-HUB (« Nom ; Type ; Prix HT (EUR) ; TVA % ; Prix TTC (EUR) ») imports as is.
 */
import { nameKey, normalizeHeader, type ClientImportTable } from '@/lib/clients/import';
import { parseMoney, parseQuantity } from '@/lib/tenders/parse-number';

export const CATALOGUE_IMPORT_FIELDS = [
  'name',
  'reference',
  'type',
  'description',
  'unit',
  'priceExcludingTax',
  'priceIncludingTax',
  'vatRate',
  'costPriceExcludingTax',
] as const;

export type CatalogueImportField = (typeof CATALOGUE_IMPORT_FIELDS)[number];
export type CatalogueImportMapping = Array<CatalogueImportField | null>;
export type CatalogueImportTable = ClientImportTable;

/** A row ready for POST /api/catalogue/import (createCatalogueItemSchema), plus what the browser found wrong. */
export type CatalogueImportPayload = {
  name?: string;
  type: 'product' | 'service';
  description?: string;
  unit?: string;
  /** Cents. */
  priceExcludingTax?: number;
  vatRate: number;
  /** Cents. */
  costPriceExcludingTax?: number;
};

/** Problems found while reading a row (the server never sees an unreadable amount as a valid 0). */
export type CatalogueRowIssueCode = 'unknownType' | 'invalidPrice' | 'invalidVatRate' | 'invalidCostPrice' | 'missingPrice';

export type CatalogueImportRow = { payload: CatalogueImportPayload; issues: Array<{ field: CatalogueImportField; code: CatalogueRowIssueCode }> };

/** Header synonyms (normalized with normalizeHeader), French and English. */
const HEADER_SYNONYMS: Record<CatalogueImportField, string[]> = {
  name: ['nom', 'designation', 'libelle', 'intitule', 'article', 'produit', 'nom du produit', 'nom de l article', 'nom article', 'produit service', 'prestation', 'ouvrage', 'name', 'item', 'item name', 'product', 'product name', 'title'],
  reference: ['reference', 'ref', 'ref article', 'reference article', 'code', 'code article', 'code produit', 'n article', 'numero article', 'sku', 'item code', 'product code', 'part number'],
  type: ['type', 'nature', 'genre', 'type d article', 'produit ou service', 'produit service type', 'kind', 'item type'],
  description: ['description', 'descriptif', 'detail', 'details', 'description detaillee', 'commentaire', 'commentaires', 'notes', 'note', 'remarque', 'remarques', 'long description'],
  unit: ['unite', 'u', 'unit', 'uom', 'unite de mesure', 'unite de vente', 'unit of measure', 'mesure'],
  priceExcludingTax: ['prix ht', 'prix unitaire ht', 'pu ht', 'p u ht', 'prix ht eur', 'prix de vente ht', 'prix vente ht', 'tarif ht', 'montant ht', 'prix', 'prix unitaire', 'pu', 'tarif', 'prix de vente', 'price', 'unit price', 'price excl vat', 'price excl vat eur', 'price excluding tax', 'sale price', 'selling price', 'net price'],
  priceIncludingTax: ['prix ttc', 'prix unitaire ttc', 'pu ttc', 'p u ttc', 'prix ttc eur', 'prix de vente ttc', 'tarif ttc', 'montant ttc', 'price incl vat', 'price incl vat eur', 'price including tax', 'gross price'],
  vatRate: ['tva', 'tva %', 'taux tva', 'taux de tva', 'tva pourcent', 'vat', 'vat %', 'vat rate', 'tax rate', 'tax', 'taxe'],
  costPriceExcludingTax: ['prix d achat', 'prix achat', 'prix d achat ht', 'prix achat ht', 'cout', 'cout ht', 'cout unitaire', 'prix de revient', 'prix revient', 'pa ht', 'purchase price', 'cost', 'cost price', 'unit cost'],
};

const EXACT = new Map<string, CatalogueImportField>();
for (const field of CATALOGUE_IMPORT_FIELDS) for (const synonym of HEADER_SYNONYMS[field]) if (!EXACT.has(normalizeHeader(synonym))) EXACT.set(normalizeHeader(synonym), field);
const BY_LENGTH = [...EXACT.entries()].sort((a, b) => b[0].length - a[0].length);

/** The field of one header: exact synonym, else the longest synonym it starts with, else one found inside it as words. */
export function matchCatalogueHeader(header: string): CatalogueImportField | null {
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

/** For the file reader: a header row is the one with the most catalogue headers. */
export const isCatalogueHeader = (header: string): boolean => matchCatalogueHeader(header) !== null;

/** Column → field, each field used once (the first column wins). */
export function guessCatalogueImportMapping(headers: readonly string[]): CatalogueImportMapping {
  const used = new Set<CatalogueImportField>();
  return headers.map((header) => {
    const field = matchCatalogueHeader(header);
    if (!field || used.has(field)) return null;
    used.add(field);
    return field;
  });
}

/** Assigns `field` to `column`, freeing the column that held it before. */
export function setCatalogueMappingField(mapping: CatalogueImportMapping, column: number, field: CatalogueImportField | null): CatalogueImportMapping {
  return mapping.map((current, index) => {
    if (index === column) return field;
    return field && current === field ? null : current;
  });
}

function clean(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text === '' ? undefined : text;
}

export function catalogueRowValues(cells: readonly string[], mapping: CatalogueImportMapping): Partial<Record<CatalogueImportField, string>> {
  const values: Partial<Record<CatalogueImportField, string>> = {};
  mapping.forEach((field, index) => {
    // The description keeps its line breaks; every other cell is one line.
    const raw = cells[index];
    const value = field === 'description' ? (raw ?? '').replace(/\r\n?/g, '\n').trim() || undefined : clean(raw);
    if (field && value !== undefined) values[field] = value;
  });
  return values;
}

const PRODUCT_WORDS = new Set(['produit', 'produits', 'article', 'articles', 'fourniture', 'fournitures', 'materiel', 'materiels', 'materiau', 'materiaux', 'marchandise', 'marchandises', 'piece', 'pieces', 'product', 'products', 'item', 'items', 'goods', 'material', 'materials', 'part', 'parts', 'p']);
const SERVICE_WORDS = new Set(['service', 'services', 'prestation', 'prestations', 'main d oeuvre', 'main oeuvre', 'mo', 'travaux', 'travail', 'intervention', 'interventions', 'forfait', 'labour', 'labor', 'work', 's']);

/** "Produit", "Fourniture", "Article" → product; "Service", "Prestation", "Main-d'œuvre" → service; anything else null. */
export function parseCatalogueType(value: string | null | undefined): 'product' | 'service' | null {
  const key = normalizeHeader(value ?? '');
  if (!key) return null;
  if (PRODUCT_WORDS.has(key)) return 'product';
  if (SERVICE_WORDS.has(key)) return 'service';
  return null;
}

/** "17", "17 %", "17,0", "0,17" (a share) → 17; null when unreadable or out of 0–100. */
export function parseVatRate(value: string | null | undefined): number | null {
  const text = clean(value);
  if (!text) return null;
  const hasPercent = text.includes('%');
  const number = parseQuantity(text.replace(/%/g, '').trim());
  if (number === null) return null;
  // A share written as a fraction (0.17) is a rate of 17 %; "0" stays 0 %.
  const rate = !hasPercent && number > 0 && number < 1 ? Math.round(number * 10000) / 100 : number;
  return rate >= 0 && rate <= 100 ? Math.round(rate * 100) / 100 : null;
}

/** Euros → cents. */
function cents(euros: number): number {
  return Math.round(euros * 100);
}

/**
 * One row → the create body and the problems the browser found. VAT: the column, else `defaultVatRate`. Price: the
 * « Prix HT » column, else « Prix TTC » ÷ (1 + rate). Type: the column, else product. A reference is kept at the top
 * of the description (catalogue items have no reference field): « Réf. : ABC-12 ».
 */
export function normalizeCatalogueImportRow(
  values: Partial<Record<CatalogueImportField, string>>,
  options: { defaultVatRate: number; locale?: 'en' | 'fr' }
): CatalogueImportRow {
  const issues: CatalogueImportRow['issues'] = [];

  let type: 'product' | 'service' = 'product';
  if (values.type) {
    const parsed = parseCatalogueType(values.type);
    if (parsed) type = parsed;
    else issues.push({ field: 'type', code: 'unknownType' });
  }

  let vatRate = options.defaultVatRate;
  if (values.vatRate) {
    const parsed = parseVatRate(values.vatRate);
    if (parsed === null) issues.push({ field: 'vatRate', code: 'invalidVatRate' });
    else vatRate = parsed;
  }

  const payload: CatalogueImportPayload = { type, vatRate };
  if (values.name) payload.name = values.name;
  if (values.unit) payload.unit = values.unit;

  if (values.priceExcludingTax) {
    const euros = parseMoney(values.priceExcludingTax);
    if (euros === null) issues.push({ field: 'priceExcludingTax', code: 'invalidPrice' });
    else payload.priceExcludingTax = cents(euros);
  } else if (values.priceIncludingTax) {
    const euros = parseMoney(values.priceIncludingTax);
    if (euros === null) issues.push({ field: 'priceIncludingTax', code: 'invalidPrice' });
    else payload.priceExcludingTax = Math.round(cents(euros) / (1 + vatRate / 100));
  } else {
    issues.push({ field: 'priceExcludingTax', code: 'missingPrice' });
  }

  if (values.costPriceExcludingTax) {
    const euros = parseMoney(values.costPriceExcludingTax);
    if (euros === null) issues.push({ field: 'costPriceExcludingTax', code: 'invalidCostPrice' });
    else payload.costPriceExcludingTax = cents(euros);
  }

  const referenceLabel = options.locale === 'en' ? 'Ref.' : 'Réf. :';
  const description = [values.reference ? `${referenceLabel} ${values.reference}` : null, values.description ?? null].filter(Boolean).join('\n');
  if (description) payload.description = description;

  return { payload, issues };
}

/**
 * Duplicate key of an item: its name (case, accents and punctuation ignored), whatever the type: a file without a
 * « Type » column reads every row as a product and must not create a second « Pose » next to the service.
 */
export function catalogueDuplicateKey(item: { name?: string | null }): string {
  return nameKey(item.name);
}
