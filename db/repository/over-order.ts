/**
 * Client report 24 Dec 2026 P2-24: compares what is ordered for a site (all its orders) with what the site needs
 * (« prévu » of « Contrôle matériel »). Rule: lib/materials/over-order.ts. Quantities only. Server-only.
 */
import mongoose from "mongoose";

import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import { projectMaterialFlows } from "@/db/repository/project-material-flow";
import { isFarAboveNeed, type OverOrder } from "@/lib/materials/over-order";
import { roundQty } from "@/lib/money";
import { unitText } from "@/lib/units/display";

type ObjectIdT = mongoose.Types.ObjectId;

export async function overOrdersOf(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT | null | undefined;
  lines: ReadonlyArray<{ materialId?: ObjectIdT | null; quantity: number }>;
  /** The lines are already part of the site's orders (approved, sent); a draft or an offer is added to them. */
  counted: boolean;
}): Promise<OverOrder[]> {
  const { companyId, projectId } = params;
  const adding = new Map<string, number>();
  for (const line of params.lines) if (line.materialId) adding.set(String(line.materialId), roundQty((adding.get(String(line.materialId)) ?? 0) + line.quantity));
  if (!projectId || adding.size === 0) return [];
  const materialIds = [...adding.keys()].map((id) => new mongoose.Types.ObjectId(id));
  const [needs, flows, materials] = await Promise.all([
    MaterialRequirement.aggregate<{ _id: ObjectIdT; planned: number }>([
      { $match: { companyId, projectId, materialId: { $in: materialIds }, deletedAt: null, status: { $ne: "cancelled" } } },
      { $group: { _id: "$materialId", planned: { $sum: "$requiredQty" } } },
    ]),
    projectMaterialFlows({ companyId, projectId, materialIds }),
    Material.find({ _id: { $in: materialIds }, companyId }).select("name unit packaging").lean<Array<{ _id: ObjectIdT; name: string; unit: string; packaging?: { contentQty?: number | null } | null }>>(),
  ]);
  const plannedOf = new Map(needs.map((row) => [String(row._id), roundQty(row.planned)]));
  return materials.flatMap((material) => {
    const id = String(material._id);
    const planned = plannedOf.get(id) ?? 0;
    const flow = flows.get(id);
    // From the depot too: the site already has those goods.
    const ordered = roundQty((flow?.ordered ?? 0) + (flow?.fromDepot ?? 0) + (params.counted ? 0 : (adding.get(id) ?? 0)));
    return isFarAboveNeed(ordered, planned, material.packaging?.contentQty) ? [{ name: material.name, unit: unitText(material.unit), ordered, planned }] : [];
  });
}
