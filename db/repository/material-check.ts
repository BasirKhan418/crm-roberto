/**
 * Client spec 21 Dec 2026 §5.6 « Contrôle du décompte matériel (par chantier) »: one row per article of the site with
 *  - prévu au devis: the requirements of the project (from the quote's work items, or added by hand);
 *  - commandé: the lines of the project's orders that were really ordered (approved, sent, delivered);
 *  - livré: what those orders delivered ON SITE + what the loading slips took from the depot, minus the returns
 *    (lib/materials/project-flow.ts: the same figures as « Matériaux » and « Bons de chargement »);
 *  - posé: from the progress (§3.1) — work-item quantity done × the requirement's share of that work item; a requirement
 *    without a work item counts what was declared used on site (a loaded van installs nothing).
 * Gaps (red in the table): ordered < planned, delivered < ordered, installed > delivered. Quantities only (no money).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import StockMovement from "@/db/models/StockMovement";
import WorkItem from "@/db/models/WorkItem";
import { LOADING_SLIP_KEY, projectMaterialFlows } from "@/db/repository/project-material-flow";
import { EMPTY_FLOW, materialFlow } from "@/lib/materials/project-flow";
import { roundQty } from "@/lib/money";

type ObjectIdT = mongoose.Types.ObjectId;

export type MaterialCheckRow = {
  materialId: string;
  name: string;
  unit: string;
  packaging: { label: string; contentQty: number } | null;
  planned: number;
  /** Part of « prévu » added by hand on the project, not in the quote. */
  plannedByHand: number;
  ordered: number;
  delivered: number;
  /** Part of « livré » that came from the depot (loading slips out − returns). */
  fromDepot: number;
  /** On the site now: delivered − returned − used. */
  onSite: number;
  installed: number | null;
  gaps: { toOrder: number; notDelivered: number; installedOverDelivered: number };
};

export async function getMaterialCheck(params: { companyId: ObjectIdT; projectId: ObjectIdT }): Promise<{ items: MaterialCheckRow[] }> {
  await ConnectDb();
  const { companyId, projectId } = params;
  const [requirements, flows, depotUses] = await Promise.all([
    MaterialRequirement.find({ companyId, projectId, deletedAt: null, status: { $ne: "cancelled" } })
      .select("materialId workItemId requiredQty")
      .lean<Array<{ materialId: ObjectIdT; workItemId?: ObjectIdT | null; requiredQty: number }>>(),
    projectMaterialFlows({ companyId, projectId }),
    // Used on site straight from the depot, without a loading slip (« Utiliser » on a need).
    StockMovement.aggregate<{ _id: ObjectIdT; quantity: number }>([
      { $match: { companyId, projectId, type: "consumption", idempotencyKey: { $not: LOADING_SLIP_KEY } } },
      { $group: { _id: "$materialId", quantity: { $sum: "$quantity" } } },
    ]),
  ]);
  const workItemIds = [...new Set(requirements.map((row) => row.workItemId).filter(Boolean).map(String))].map((id) => new mongoose.Types.ObjectId(id));
  const workItems = workItemIds.length
    ? await WorkItem.find({ _id: { $in: workItemIds }, companyId, projectId })
        .select("_id contractQuantity completedQuantity completedPercent")
        .lean<Array<{ _id: ObjectIdT; contractQuantity?: number; completedQuantity?: number; completedPercent?: number }>>()
    : [];
  const workItemMap = new Map(workItems.map((row) => [String(row._id), row]));

  const rows = new Map<string, { planned: number; plannedByHand: number; installed: number; installedKnown: boolean }>();
  const row = (id: unknown) => {
    const key = String(id);
    if (!rows.has(key)) rows.set(key, { planned: 0, plannedByHand: 0, installed: 0, installedKnown: false });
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
    }
    // Client report 24 Dec 2026 P3-28: a need added by hand is not « prévu au devis ».
    if (!requirement.workItemId) entry.plannedByHand += requirement.requiredQty;
  }
  for (const materialId of flows.keys()) row(materialId);
  // Without a work item that measures it, what was declared used is what is installed. A loaded van installs nothing.
  const usedOf = new Map<string, number>();
  for (const [materialId, flow] of flows) if (flow.siteUsed > 0) usedOf.set(materialId, flow.siteUsed);
  for (const use of depotUses) usedOf.set(String(use._id), roundQty((usedOf.get(String(use._id)) ?? 0) + use.quantity));
  for (const [materialId, used] of usedOf) {
    const entry = row(materialId);
    if (entry.installedKnown) continue;
    entry.installed = used;
    entry.installedKnown = true;
  }
  if (rows.size === 0) return { items: [] };
  const materials = await Material.find({ _id: { $in: [...rows.keys()].map((id) => new mongoose.Types.ObjectId(id)) }, companyId })
    .select("_id name unit packaging")
    .lean<Array<{ _id: ObjectIdT; name: string; unit: string; packaging?: { label: string; contentQty: number } | null }>>();
  const items: MaterialCheckRow[] = materials.map((material) => {
    const entry = rows.get(String(material._id))!;
    const planned = roundQty(entry.planned);
    const flow = flows.get(String(material._id)) ?? materialFlow(EMPTY_FLOW);
    const { ordered, received, fromDepot, delivered, onSite } = flow;
    const installed = entry.installedKnown ? roundQty(entry.installed) : null;
    return {
      materialId: String(material._id),
      name: material.name,
      unit: material.unit,
      packaging: material.packaging?.label && material.packaging.contentQty > 0 ? { label: material.packaging.label, contentQty: material.packaging.contentQty } : null,
      planned,
      plannedByHand: roundQty(entry.plannedByHand),
      ordered,
      delivered,
      fromDepot,
      onSite,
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
