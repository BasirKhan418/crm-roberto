/**
 * M04/B3: detection of the header row of a BOQ table by French / English synonyms. Pure.
 *   number: N°, No, Num, Réf, Repère, Art., Article, Code, Item, Poste, Pos.
 *   description: Désignation, Libellé, Description, Ouvrage, Nature des travaux, Prestation
 *   unit: U, Unité, Unit, Un.
 *   quantity: Qté, Quantité, Qty, Quantity, Quant.
 *   unitPrice: PU, P.U., P.U. HT, Prix unitaire (HT), Prix unit. HT, Prix HT, Unit price, Rate
 *   total: Montant, Total, Total HT, Prix total, Amount
 *   vat: TVA, Taux TVA, TVA %, VAT
 * Currency marks in a header ("PU HT (€)", "Total EUR") are ignored.
 * A row is a header when it maps the description AND (quantity or unit) and at least 3 roles in total.
 */
import type { ColumnRole } from "@/lib/tenders/extract/types";

function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[°º]/g, "o")
    .replace(/[%€]/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(euros?|eur|chf|en)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SYNONYMS: Record<ColumnRole, RegExp> = {
  number: /^(n o|no|n|num|numero|nr|ref|reference|repere|art|article|code|item|poste|pos|position|chapitre)$/,
  description: /^(designation|designations|libelle|description|ouvrage|ouvrages|nature des travaux|prestation|prestations|designation des ouvrages|description des travaux|intitule)$/,
  unit: /^(u|un|unite|unites|unit|units|uom)$/,
  quantity: /^(qte|qtes|quantite|quantites|qty|quantity|quantities|quant|qt)$/,
  unitPrice: /^(pu|p u|pu ht|p u ht|p u h t|pu h t|prix unitaire|prix unitaire ht|prix unitaire h t|prix unit|prix unit ht|prix unit h t|prix u ht|prix ht|prix|unit price|unit rate|rate|price)$/,
  total: /^(montant|montant ht|montant h t|total|total ht|total h t|prix total|prix total ht|amount|montant total|montant total ht|total price)$/,
  vat: /^(tva|t v a|taux tva|taux de tva|tx tva|vat|vat rate)$/,
};

const ROLE_ORDER: ColumnRole[] = ["number", "description", "unit", "quantity", "unitPrice", "total", "vat"];

/** Role of one header cell text, or null. */
export function headerRole(cell: string): ColumnRole | null {
  const folded = fold(cell);
  if (!folded) return null;
  for (const role of ROLE_ORDER) {
    if (SYNONYMS[role].test(folded)) return role;
  }
  return null;
}

/** Column index of each role in a row of cells (first match wins per role), or null when it is not a header. */
export function detectHeaderRow(cells: readonly string[]): Partial<Record<ColumnRole, number>> | null {
  const map: Partial<Record<ColumnRole, number>> = {};
  cells.forEach((cell, index) => {
    const role = headerRole(cell);
    if (role && map[role] === undefined) map[role] = index;
  });
  const roles = Object.keys(map).length;
  if (map.description === undefined) return null;
  if (map.quantity === undefined && map.unit === undefined) return null;
  return roles >= 3 ? map : null;
}
