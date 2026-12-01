/**
 * M03/B6.4: catalogue cost price visibility. The cost price (and the margin derived from it) is shown only to
 * callers with projectFinancials:view OR catalogue:manage; everyone else gets the item without those keys
 * (stripFinancials "catalogue", explicit paths costPriceExcludingTax + marginPct).
 */
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { roundMoney } from "@/lib/money";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** `auth` must come from a catalogue:* authorization (its permissions are the catalogue module's). */
export async function canViewCatalogueCost(auth: Granted): Promise<boolean> {
  if (auth.permissions.canManage) return true;
  return canViewProjectFinancials(auth);
}

/** Margin % on the sale price excl. VAT, null unless both prices exist and the sale price is > 0. */
export function catalogueMarginPct(priceExcludingTax: unknown, costPriceExcludingTax: unknown): number | null {
  if (typeof priceExcludingTax !== "number" || typeof costPriceExcludingTax !== "number") return null;
  if (!Number.isFinite(priceExcludingTax) || !Number.isFinite(costPriceExcludingTax) || priceExcludingTax <= 0) return null;
  return roundMoney(((priceExcludingTax - costPriceExcludingTax) / priceExcludingTax) * 100);
}

/** Adds `marginPct`, then strips the cost keys when the caller may not see them. */
export function presentCatalogueItem<T>(item: T, canViewCost: boolean): T {
  if (!item || typeof item !== "object") return item;
  const row = item as Record<string, unknown>;
  const withMargin = {
    ...row,
    costPriceExcludingTax: row.costPriceExcludingTax ?? null,
    marginPct: catalogueMarginPct(row.priceExcludingTax, row.costPriceExcludingTax),
  };
  return stripFinancials("catalogue", withMargin, canViewCost) as T;
}
