/**
 * Garage sector: the parts / labour split of a document that carries a vehicle (null otherwise: other trades'
 * documents are unchanged). Loads the catalogue item types of the lines.
 */
import mongoose from "mongoose";

import CatalogueItem from "@/db/models/Catelogue";
import { computeSupplySplit, type SupplySplit } from "@/lib/vehicles/supply-split";

type Line = { productId?: unknown; unit?: string | null; kind?: string | null; lineType?: string | null; totalExcludingTax?: number | null };

export async function supplySplitFor(document: { companyId?: unknown; vehicleId?: unknown; lineItems?: ReadonlyArray<Line> | null }): Promise<SupplySplit | null> {
  if (!document.vehicleId) return null;
  // Catalogue items of the document's company only (a line's productId never reads another company's catalogue).
  if (!document.companyId || !/^[a-f0-9]{24}$/i.test(String(document.companyId))) return computeSupplySplit(document.lineItems ?? [], new Map());
  const companyId = new mongoose.Types.ObjectId(String(document.companyId));
  const lines = document.lineItems ?? [];
  const ids = [...new Set(lines.map((line) => (line.productId ? String(line.productId) : "")).filter((id) => /^[a-f0-9]{24}$/i.test(id)))];
  const items = ids.length
    ? await CatalogueItem.find({ companyId, _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } })
        .select("_id type")
        .lean<Array<{ _id: mongoose.Types.ObjectId; type?: string | null }>>()
    : [];
  return computeSupplySplit(lines, new Map(items.map((item) => [String(item._id), item.type ?? ""])));
}
