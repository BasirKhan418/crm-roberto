/**
 * Client spec 21 Dec 2026 §3.4 / §5.1: one server-side search over the company's catalogue (and, with AS1, every
 * supplier catalogue) for the quote lines, the extra-work report and the price requests. Each hit says where it comes
 * from (badge) and carries the unit and the price excl. VAT (cents) — the price only for callers allowed to see it.
 */
import ConnectDb from "@/db/connectDb";
import CatalogueItem from "@/db/models/Catelogue";
import { escapeRegex } from "@/lib/custom-fields/values";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

export const CATALOGUE_SEARCH_LIMIT = 20;

export type CatalogueHit = {
  id: string;
  source: "catalogue" | "supplier";
  name: string;
  description: string | null;
  unit: string | null;
  /** Sale price excl. VAT in cents (own catalogue only); null when hidden. A supplier article never prefills the sale price. */
  unitPriceExclTax: number | null;
  /** Supplier articles: the negotiated / list purchase price in cents, shown as a hint only (§5.1); null when hidden. */
  purchasePriceExclTax?: number | null;
  vatRate: number | null;
  reference: string | null;
  supplierId: string | null;
  supplierName: string | null;
};

type SupplierSearch = (params: { scope: TenantScope; q: string; limit: number; withPrices: boolean }) => Promise<CatalogueHit[]>;
let supplierSearch: SupplierSearch | null = null;
/** AS1 registers the supplier catalogues here (kept out of this module so the search has no cycle). */
export function registerSupplierCatalogueSearch(search: SupplierSearch) {
  supplierSearch = search;
}

export async function searchCatalogue(params: { scope: TenantScope; q: string; limit?: number; withPrices: boolean; withPurchasePrices?: boolean; includeSuppliers?: boolean }): Promise<CatalogueHit[]> {
  await ConnectDb();
  const limit = Math.max(1, Math.min(CATALOGUE_SEARCH_LIMIT, params.limit ?? CATALOGUE_SEARCH_LIMIT));
  const q = params.q.trim().slice(0, 100);
  const pattern = q ? new RegExp(escapeRegex(q), "i") : null;
  const own = await CatalogueItem.find(scopedFilter(params.scope, "user", pattern ? { $or: [{ name: pattern }, { description: pattern }] } : {}))
    .select("_id name description unit priceExcludingTax vatRate")
    .sort(pattern ? { name: 1 } : { updatedAt: -1 })
    .limit(limit)
    .lean<Array<{ _id: unknown; name: string; description?: string | null; unit?: string | null; priceExcludingTax?: number; vatRate?: number | null }>>();
  const hits: CatalogueHit[] = own.map((item) => ({
    id: String(item._id),
    source: "catalogue",
    name: item.name,
    description: item.description ?? null,
    unit: item.unit ?? null,
    unitPriceExclTax: params.withPrices && typeof item.priceExcludingTax === "number" ? item.priceExcludingTax : null,
    vatRate: typeof item.vatRate === "number" ? item.vatRate : null,
    reference: null,
    supplierId: null,
    supplierName: null,
  }));
  if (params.includeSuppliers !== false && supplierSearch && q) {
    hits.push(...(await supplierSearch({ scope: params.scope, q, limit, withPrices: params.withPurchasePrices === true })));
  }
  return hits.slice(0, limit * 2);
}
