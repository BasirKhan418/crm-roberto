/**
 * M04/B3: detection of the header row of a BOQ table by French / English synonyms. Pure.
 *   number: N°, No, Num, Réf, Repère, Art., Article, Code, Item, Poste, Pos.
 *   description: Désignation, Libellé, Description, Ouvrage, Nature des travaux, Prestation
 *   unit: U, Unité, Unit, Un.
 *   quantity: Qté, Quantité, Qty, Quantity, Quant.
 *   unitPrice: PU, P.U., Prix unitaire, Unit price, Rate
 *   total: Montant, Total, Prix total, Amount
 * A row is a header when it maps the description AND (quantity or unit) and at least 3 roles in total.
 */
import type { ColumnRole } from "@/lib/tenders/extract/types";

function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[°º]/g, "o")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SYNONYMS: Record<ColumnRole, RegExp> = {
  number: /^(n o|no|n|num|numero|nr|ref|reference|repere|art|article|code|item|poste|pos|position|chapitre)$/,
  description: /^(designation|designations|libelle|description|ouvrage|ouvrages|nature des travaux|prestation|prestations|designation des ouvrages|description des travaux|intitule)$/,
  unit: /^(u|un|unite|unites|unit|units|uom)$/,
  quantity: /^(qte|qtes|quantite|quantites|qty|quantity|quantities|quant|qt)$/,
  unitPrice: /^(pu|p u|pu ht|p u ht|prix unitaire|prix unitaire ht|prix unit|unit price|rate|pu euro|pu eur)$/,
  total: /^(montant|montant ht|total|total ht|prix total|amount|montant total|total eur|montant eur)$/,
};

const ROLE_ORDER: ColumnRole[] = ["number", "description", "unit", "quantity", "unitPrice", "total"];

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
