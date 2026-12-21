/**
 * Client spec 21 Dec 2026 §5.6 « Contrôle du décompte matériel (par chantier) »: one row per article of the site with
 *  - prévu au devis: the requirements of the project (from the quote's work items, or added by hand);
 *  - commandé: the lines of the project's orders that were really ordered (approved, sent, delivered);
 *  - livré: what those orders delivered + what the loading slips took from the depot, minus the returns;
 *  - posé: from the progress (§3.1) — work-item quantity done × the requirement's share of that work item; a requirement
 *    without a work item counts what was consumed on site.
 * Gaps (red in the table): ordered < planned, delivered < ordered, installed > delivered. Quantities only (no money).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import LoadingSlip from "@/db/models/LoadingSlip";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import WorkItem from "@/db/models/WorkItem";
import { roundQty } from "@/lib/money";

type ObjectIdT = mongoose.Types.ObjectId;

export type MaterialCheckRow = {
  materialId: string;
  name: string;
  unit: string;
  packaging: { label: string; contentQty: number } | null;
  planned: number;
  ordered: number;
  delivered: number;
  /** Part of « livré » that came from the depot (loading slips out − returns). */
  fromDepot: number;
  installed: number | null;
  gaps: { toOrder: number; notDelivered: number; installedOverDelivered: number };
};

const ORDERED_STATUSES = ["approved", "sent", "partially_received", "received"];

export async function getMaterialCheck(params: { companyId: ObjectIdT; projectId: ObjectIdT }): Promise<{ items: MaterialCheckRow[] }> {
  await ConnectDb();
  const { companyId, projectId } = params;
  const [requirements, orders, slips] = await Promise.all([
    MaterialRequirement.find({ companyId, projectId, deletedAt: null, status: { $ne: "cancelled" } })
      .select("materialId workItemId requiredQty consumedQty")
      .lean<Array<{ materialId: ObjectIdT; workItemId?: ObjectIdT | null; requiredQty: number; consumedQty?: number }>>(),
    PurchaseOrder.find({ companyId, projectId, deletedAt: null, status: { $in: ORDERED_STATUSES } })
      .select("lines.materialId lines.quantity lines.receivedQty status")
      .lean<Array<{ status: string; lines: Array<{ materialId: ObjectIdT; quantity: number; receivedQty?: number }> }>>(),
    LoadingSlip.find({ companyId, projectId }).select("direction lines.materialId lines.quantity").lean<Array<{ direction: "out" | "return"; lines: Array<{ materialId: ObjectIdT; quantity: number }> }>>(),
  ]);
  const workItemIds = [...new Set(requirements.map((row) => row.workItemId).filter(Boolean).map(String))].map((id) => new mongoose.Types.ObjectId(id));
  const workItems = workItemIds.length
    ? await WorkItem.find({ _id: { $in: workItemIds }, companyId, projectId })
        .select("_id contractQuantity completedQuantity completedPercent")
        .lean<Array<{ _id: ObjectIdT; contractQuantity?: number; completedQuantity?: number; completedPercent?: number }>>()
    : [];
  const workItemMap = new Map(workItems.map((row) => [String(row._id), row]));

  const rows = new Map<string, { planned: number; ordered: number; received: number; fromDepot: number; installed: number; installedKnown: boolean }>();
  const row = (id: unknown) => {
    const key = String(id);
    if (!rows.has(key)) rows.set(key, { planned: 0, ordered: 0, received: 0, fromDepot: 0, installed: 0, installedKnown: false });
    return rows.get(key)!;
  };
  for (const requirement of requirements) {
    const entry = row(requirement.materialId);
    entry.planned += requirement.requiredQty;
    const workItem = requirement.workItemId ? workItemMap.get(String(requirement.workItemId)) : undefined;
    if (workItem) {
      const contract = workItem.contractQuantity ?? 0;
      // Share of the work item done (quantity, else percent for lump-sum lines) × the material needed for it.
      const done = contract > 0 ? (workItem.completedQuantity ?? 0) / contract : (workItem.completedPercent ?? 0) / 100;
      entry.installed += Math.max(0, done) * requirement.requiredQty;
      entry.installedKnown = true;
    } else {
      entry.installed += requirement.consumedQty ?? 0;
      entry.installedKnown = entry.installedKnown || (requirement.consumedQty ?? 0) > 0;
    }
  }
  for (const order of orders) {
    for (const line of order.lines) {
      const entry = row(line.materialId);
      entry.ordered += line.quantity;
      entry.received += line.receivedQty ?? 0;
    }
  }
  for (const slip of slips) {
    for (const line of slip.lines) {
      const entry = row(line.materialId);
      entry.fromDepot += slip.direction === "out" ? line.quantity : -line.quantity;
    }
  }
  if (rows.size === 0) return { items: [] };
  const materials = await Material.find({ _id: { $in: [...rows.keys()].map((id) => new mongoose.Types.ObjectId(id)) }, companyId })
    .select("_id name unit packaging")
    .lean<Array<{ _id: ObjectIdT; name: string; unit: string; packaging?: { label: string; contentQty: number } | null }>>();
  const items: MaterialCheckRow[] = materials.map((material) => {
    const entry = rows.get(String(material._id))!;
    const planned = roundQty(entry.planned);
    const ordered = roundQty(entry.ordered);
    const received = roundQty(entry.received);
    const fromDepot = roundQty(Math.max(0, entry.fromDepot));
    const delivered = roundQty(received + fromDepot);
    const installed = entry.installedKnown ? roundQty(entry.installed) : null;
    return {
      materialId: String(material._id),
      name: material.name,
      unit: material.unit,
      packaging: material.packaging?.label && material.packaging.contentQty > 0 ? { label: material.packaging.label, contentQty: material.packaging.contentQty } : null,
      planned,
      ordered,
      delivered,
      fromDepot,
      installed,
      gaps: {
        // Planned but neither ordered for the site nor brought from the depot.
        toOrder: roundQty(Math.max(0, planned - ordered - fromDepot)),
        // Ordered but not (yet) delivered by the supplier.
        notDelivered: roundQty(Math.max(0, ordered - received)),
        // More installed than arrived on site: a delivery or a loading slip is missing.
        installedOverDelivered: installed !== null && installed > delivered ? roundQty(installed - delivered) : 0,
      },
    };
  });
  items.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return { items };
}
