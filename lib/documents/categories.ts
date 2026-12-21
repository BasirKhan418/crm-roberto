/**
 * Client spec 21 Dec 2026 §3.7 — document categories, two separate areas:
 *  - company documents (Gestion interne › Documents; documents without a project): TVA, Comptabilité, Banque,
 *    Contrats, Rapports, Assurances, Personnel, Administratif;
 *  - site documents (project Documents tab): Appel d'offres & plans, Fiches techniques, Avenants, PV, Photos,
 *    Garanties, Administratif.
 * Categories (and sub-categories, e.g. TVA › Déclarations 2026) are the company's own: created, renamed and
 * deleted freely. The defaults are seeded once per company (systemKey) and shown in the user's language until
 * renamed. Documents filed before categories existed (or filed by the server with a legacy `category`) are shown
 * in the matching default category through `legacyCondition` — no migration needed to see them in the right tab.
 */
export const DOCUMENT_CATEGORY_SCOPES = ["company", "project"] as const;
export type DocumentCategoryScope = (typeof DOCUMENT_CATEGORY_SCOPES)[number];

export const DEFAULT_DOCUMENT_CATEGORIES: Record<DocumentCategoryScope, readonly string[]> = {
  company: ["vat", "accounting", "bank", "contracts", "reports", "insurance", "staff", "administrative"],
  project: ["tender_plans", "datasheets", "amendments", "pv", "photos", "guarantees", "administrative"],
};

export const DOCUMENT_CATEGORY_NAME_MAX = 60;
/** Per scope, top-level + sub-categories together. */
export const DOCUMENT_CATEGORIES_MAX = 200;
/** Sub-categories go one level deep (TVA › Déclarations 2026). */
export const DOCUMENT_CATEGORY_DEPTH_MAX = 2;

const INSURANCE_TYPES = ["insurance_rc", "insurance_decennale"];

/**
 * Mongo condition (on top of `categoryId: null`) of the documents that belong to a default category through their
 * legacy fields. null = none.
 */
export function legacyCondition(scope: DocumentCategoryScope, systemKey: string): Record<string, unknown> | null {
  if (scope === "company") {
    switch (systemKey) {
      case "accounting":
        return { category: { $in: ["invoice", "quote"] } };
      case "contracts":
        return { category: "contract" };
      case "reports":
        return { category: "report" };
      case "insurance":
        return { adminType: { $in: INSURANCE_TYPES } };
      case "administrative":
        return { category: "admin", adminType: { $nin: INSURANCE_TYPES } };
      default:
        return null;
    }
  }
  switch (systemKey) {
    case "tender_plans":
      return { category: { $in: ["plan", "tender_original"] } };
    case "amendments":
      // Signed amendments are archived as immutable "contract" documents (M07/B6).
      return { category: "contract", immutable: true };
    case "pv":
      return { category: "report" };
    case "photos":
      return { category: "photo" };
    case "administrative":
      return { $or: [{ category: { $in: ["admin", "quote", "invoice"] } }, { category: "contract", immutable: { $ne: true } }] };
    default:
      return null;
  }
}

/** The same rule for one row (list display): the default category key a legacy row belongs to, or null. */
export function legacySystemKey(scope: DocumentCategoryScope, row: { category?: string | null; adminType?: string | null; immutable?: boolean | null }): string | null {
  const category = row.category ?? "other";
  if (scope === "company") {
    if (row.adminType && INSURANCE_TYPES.includes(row.adminType)) return "insurance";
    if (category === "invoice" || category === "quote") return "accounting";
    if (category === "contract") return "contracts";
    if (category === "report") return "reports";
    if (category === "admin") return "administrative";
    return null;
  }
  if (category === "plan" || category === "tender_original") return "tender_plans";
  if (category === "contract") return row.immutable ? "amendments" : "administrative";
  if (category === "report") return "pv";
  if (category === "photo") return "photos";
  if (category === "admin" || category === "quote" || category === "invoice") return "administrative";
  return null;
}

export const scopeOfDocument = (row: { projectId?: unknown }): DocumentCategoryScope => (row.projectId ? "project" : "company");
