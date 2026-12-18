/**
 * Client report 16 Dec 2026: an expense filed under « Matériaux » counts in the « Matériaux » bar of the project cost
 * breakdown, not in « Dépenses ». The category is recognised by its canonical key or slug (both normalised like
 * lib/expenses/category-i18n.ts toExpenseCategorySlug), then by its names, so "Matériaux", "materiaux", "Materials"
 * and "Building materials" all classify the same way. Every other category (or none) stays an expense.
 */
import { toExpenseCategorySlug } from "@/lib/expenses/category-i18n";

export type ExpenseCostBucket = "materials" | "expenses";

const MATERIAL_CATEGORY_KEYS = new Set([
  "materials",
  "material",
  "materiaux",
  "materiau",
  "building-materials",
  "construction-materials",
  "materiaux-de-construction",
  "materiaux-construction",
  // Garage report 18 Dec 2026 (RG20): parts bought for a repair are the garage's purchases (materials).
  "spare-parts",
  "pieces-detachees",
  "pieces",
  "parts",
  "tyres",
  "pneumatiques",
  "pneus",
  "oils-lubricants",
  "huiles-et-lubrifiants",
]);

export type ExpenseCategoryLike = {
  canonicalKey?: string | null;
  slug?: string | null;
  name?: string | null;
  nameEn?: string | null;
  nameFr?: string | null;
};

export function isMaterialExpenseCategory(category: ExpenseCategoryLike | null | undefined): boolean {
  if (!category) return false;
  const candidates = [category.canonicalKey, category.slug, category.nameFr, category.nameEn, category.name];
  return candidates.some((value) => typeof value === "string" && MATERIAL_CATEGORY_KEYS.has(toExpenseCategorySlug(value)));
}

export function expenseCostBucket(category: ExpenseCategoryLike | null | undefined): ExpenseCostBucket {
  return isMaterialExpenseCategory(category) ? "materials" : "expenses";
}
