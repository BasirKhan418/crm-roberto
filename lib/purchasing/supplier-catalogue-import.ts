/**
 * Client spec 21 Dec 2026 §5.1: import of a supplier's price list (Excel .xlsx or CSV) on the supplier record. Pure and
 * browser-safe: the file is read in the browser with the contact/catalogue reader (lib/clients/import.ts), the columns
 * are matched to « référence fournisseur, désignation, unité, conditionnement, prix tarif, catégorie », each row becomes
 * an article body and POST /api/suppliers/[id]/catalogue/import checks (preview) then writes them (a known reference
 * updates its article). Prices are euros excl. VAT, read as written ("1 234,50 €", "12.5").
 */
import { normalizeHeader } from '@/lib/clients/import';
import { parseMoney, parseQuantity } from '@/lib/tenders/parse-number';

export const SUPPLIER_CATALOGUE_FIELDS = ['reference', 'name', 'unit', 'packaging', 'listPrice', 'category'] as const;
export type SupplierCatalogueField = (typeof SUPPLIER_CATALOGUE_FIELDS)[number];
export type SupplierCatalogueMapping = Array<SupplierCatalogueField | null>;

export const SUPPLIER_CATALOGUE_IMPORT_MAX_ROWS = 5000;

const SYNONYMS: Record<SupplierCatalogueField, readonly string[]> = {
  reference: ['référence fournisseur', 'reference fournisseur', 'réf fournisseur', 'ref fournisseur', 'référence', 'reference', 'réf', 'ref', 'code article', 'code', 'article', 'sku', 'item code', 'part number'],
  name: ['désignation', 'designation', 'libellé', 'libelle', 'description', 'nom', 'produit', 'name', 'product', 'item'],
  unit: ['unité', 'unite', 'u', 'unit', 'uom', 'unité de vente', 'unite de vente'],
  packaging: ['conditionnement', 'condit', 'cond', 'colisage', 'emballage', 'packaging', 'pack', 'package'],
  listPrice: ['prix tarif', 'prix tarif ht', 'prix public', 'prix catalogue', 'prix ht', 'prix unitaire ht', 'prix unitaire', 'pu ht', 'pu', 'prix', 'tarif', 'list price', 'price', 'unit price'],
  category: ['catégorie', 'categorie', 'famille', 'gamme', 'rayon', 'category', 'family', 'group'],
};

const EXACT = new Map<string, SupplierCatalogueField>();
for (const field of SUPPLIER_CATALOGUE_FIELDS) for (const synonym of SYNONYMS[field]) if (!EXACT.has(normalizeHeader(synonym))) EXACT.set(normalizeHeader(synonym), field);
const BY_LENGTH = [...EXACT.entries()].sort((a, b) => b[0].length - a[0].length);

/** The field of one header: exact synonym, else the longest synonym it starts with, else one found inside it. */
export function matchSupplierCatalogueHeader(header: string): SupplierCatalogueField | null {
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

export const isSupplierCatalogueHeader = (header: string): boolean => matchSupplierCatalogueHeader(header) !== null;

/** Column → field, each field used once (the first column wins). */
export function guessSupplierCatalogueMapping(headers: readonly string[]): SupplierCatalogueMapping {
  const used = new Set<SupplierCatalogueField>();
  return headers.map((header) => {
    const field = matchSupplierCatalogueHeader(header);
    if (!field || used.has(field)) return null;
    used.add(field);
    return field;
  });
}

export function setSupplierCatalogueMappingField(mapping: SupplierCatalogueMapping, column: number, field: SupplierCatalogueField | null): SupplierCatalogueMapping {
  return mapping.map((current, index) => (index === column ? field : current === field && field !== null ? null : current));
}

/**
 * « Palette de 24 » → {label: "Palette", contentQty: 24}; « Rouleau 10 m² » → {label: "Rouleau", contentQty: 10};
 * « 24 » → {label: "Conditionnement", contentQty: 24}; « Seau » → {label: "Seau", contentQty: null}.
 */
export function parsePackaging(value: string | null | undefined, defaultLabel = 'Conditionnement'): { label: string; contentQty: number | null } | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const match = text.match(/(\d+(?:[.,]\d+)?)/);
  const contentQty = match ? parseQuantity(match[1].replace(',', '.')) : null;
  // Words are compared whole (split on spaces): \b does not work around « m² » or « à » in JavaScript.
  const NOISE = new Set(['de', 'du', 'des', 'of', 'x', '×', 'par', 'à', 'a', 'm²', 'm2', 'ml', 'm', 'kg', 'g', 'l', 'pc', 'pcs', 'pièce', 'pièces', 'piece', 'pieces', 'u', 'unité', 'unités', 'unit', 'units']);
  const label =
    text
      .replace(match?.[0] ?? '', ' ')
      .replace(/[()/:;,-]/g, ' ')
      .split(' ')
      .filter((word) => word && !NOISE.has(word.toLowerCase()))
      .join(' ')
      .trim() || defaultLabel;
  return { label: label.charAt(0).toUpperCase() + label.slice(1), contentQty: contentQty && contentQty > 0 ? contentQty : null };
}

export type SupplierCatalogueRowBody = {
  reference: string | null;
  name: string;
  unit: string | null;
  packaging: { label: string; contentQty: number | null } | null;
  listPriceExclTax: number | null;
  category: string | null;
};

export type SupplierCatalogueRowIssue = 'nameMissing' | 'invalidPrice';

/** One file row → article body (+ issues). A price that is not a number is an issue; an empty price stays empty. */
export function supplierCatalogueRow(cells: readonly string[], mapping: SupplierCatalogueMapping): { body: SupplierCatalogueRowBody; issues: SupplierCatalogueRowIssue[] } {
  const values: Partial<Record<SupplierCatalogueField, string>> = {};
  mapping.forEach((field, index) => {
    if (!field) return;
    const value = (cells[index] ?? '').trim();
    if (value && values[field] === undefined) values[field] = value;
  });
  const issues: SupplierCatalogueRowIssue[] = [];
  const name = (values.name ?? '').slice(0, 300);
  if (!name) issues.push('nameMissing');
  let listPriceExclTax: number | null = null;
  if (values.listPrice) {
    listPriceExclTax = parseMoney(values.listPrice);
    if (listPriceExclTax === null) issues.push('invalidPrice');
  }
  return {
    body: {
      reference: values.reference ? values.reference.slice(0, 80) : null,
      name,
      unit: values.unit ? values.unit.slice(0, 30) : null,
      packaging: parsePackaging(values.packaging),
      listPriceExclTax,
      category: values.category ? values.category.slice(0, 120) : null,
    },
    issues,
  };
}
